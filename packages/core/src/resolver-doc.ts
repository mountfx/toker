/**
 * The DTCG resolver document — our interchange format.
 *
 * A resolver document describes how to compose DTCG token sets and
 * modifiers (contextual token groups) into a resolved output per input.
 * This IS the interchange between the schema and figma/targets — no
 * invented format, no figma-shaped structure in the interchange.
 *
 * Spec: https://www.designtokens.org/tr/2025.10/resolver/
 */
import { deepClone } from './clone'

export const RESOLVER_VERSION = '2025.10'

/** inline DTCG tokens — a group object (the format spec's vocabulary) */
export interface TokenSource {
  [name: string]: unknown
}

export interface ResolverSet {
  description?: string
  /** inline DTCG token groups (we always inline — no file refs) */
  sources: TokenSource[]
  $extensions?: Record<string, unknown>
}

export interface ResolverModifier {
  description?: string
  /** context value name → inline DTCG token groups for that context */
  contexts: Record<string, TokenSource[]>
  default?: string
  $extensions?: Record<string, unknown>
}

export type ResolverOrderRef = { $ref: string }

export interface ResolverDocument {
  version: string
  name?: string
  description?: string
  sets?: Record<string, ResolverSet>
  modifiers?: Record<string, ResolverModifier>
  resolutionOrder: ResolverOrderRef[]
  $schema?: string
  $extensions?: Record<string, unknown>
}

/** minimal structural validation — the construct guarantees deeper invariants */
export function isResolverDocument(v: unknown): v is ResolverDocument {
  if (typeof v !== 'object' || v === null) return false
  const doc = v as ResolverDocument
  return doc.version === RESOLVER_VERSION && Array.isArray(doc.resolutionOrder)
}

/**
 * Structural validation of a resolver document, before construct or resolve.
 * The official DTCG format schema covers token trees, not resolver documents;
 * this checks the document-level invariants the construct and resolve rely
 * on. Returns human-readable issues — empty means valid.
 */
export function validateResolverDocument(v: unknown): string[] {
  const issues: string[] = []
  if (typeof v !== 'object' || v === null) return ['document must be an object']
  const doc = v as ResolverDocument

  if (doc.version !== RESOLVER_VERSION) {
    issues.push(`version must be "${RESOLVER_VERSION}", got ${JSON.stringify(doc.version)}`)
  }
  if (!Array.isArray(doc.resolutionOrder)) {
    issues.push('resolutionOrder must be an array')
    return issues
  }
  const sets = doc.sets ?? {}
  const modifiers = doc.modifiers ?? {}
  if (doc.sets !== undefined && typeof doc.sets !== 'object') issues.push('sets must be an object')
  if (doc.modifiers !== undefined && typeof doc.modifiers !== 'object') issues.push('modifiers must be an object')

  const isSources = (v: unknown): boolean =>
    Array.isArray(v) && v.length > 0 && v.every(s => typeof s === 'object' && s !== null && !Array.isArray(s))

  for (const [name, set] of Object.entries(sets)) {
    if (!isSources((set as ResolverSet).sources)) {
      issues.push(`sets.${name}: sources must be a non-empty array of token objects`)
    }
  }
  for (const [name, modifier] of Object.entries(modifiers)) {
    const contexts = (modifier as ResolverModifier).contexts
    if (typeof contexts !== 'object' || contexts === null || Object.keys(contexts).length === 0) {
      issues.push(`modifiers.${name}: contexts must be an object with at least one context`)
    } else {
      for (const [context, sources] of Object.entries(contexts)) {
        if (!isSources(sources)) {
          issues.push(`modifiers.${name}.contexts.${context}: sources must be a non-empty array of token objects`)
        }
      }
    }
    const def = (modifier as ResolverModifier).default
    if (def !== undefined && (typeof contexts !== 'object' || contexts === null || !(def in contexts))) {
      issues.push(`modifiers.${name}: default "${def}" is not a declared context`)
    }
  }

  for (const [i, item] of doc.resolutionOrder.entries()) {
    const ref = (item as ResolverOrderRef)?.$ref
    if (typeof ref !== 'string') {
      issues.push(`resolutionOrder[${i}]: must be { $ref }`)
      continue
    }
    if (ref.startsWith('#/sets/')) {
      if (!(ref.slice('#/sets/'.length) in sets)) {
        issues.push(`resolutionOrder[${i}]: "${ref}" references an undeclared set`)
      }
    } else if (ref.startsWith('#/modifiers/')) {
      if (!(ref.slice('#/modifiers/'.length) in modifiers)) {
        issues.push(`resolutionOrder[${i}]: "${ref}" references an undeclared modifier`)
      }
    } else {
      issues.push(`resolutionOrder[${i}]: "${ref}" must start with "#/sets/" or "#/modifiers/"`)
    }
  }
  return issues
}

/**
 * Resolves a resolver document for a given input into a flat DTCG token
 * structure (one value per token — the mode/context has been selected).
 * This is the resolver spec's §6 resolution logic.
 */
export function resolve(
  doc: ResolverDocument,
  input: Record<string, string>
): { tokens: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = []

  // 1. input validation (§6.1)
  const modifiers = doc.modifiers ?? {}
  for (const [key, value] of Object.entries(input)) {
    const modifier = modifiers[key]
    if (!modifier) {
      warnings.push(`unknown modifier "${key}"`)
      continue
    }
    if (!(value in modifier.contexts)) {
      warnings.push(`invalid context "${value}" for modifier "${key}"`)
    }
  }
  for (const [name, modifier] of Object.entries(modifiers)) {
    if (modifier.default === undefined && !(name in input)) {
      warnings.push(`missing modifier "${name}"`)
    }
  }

  // 2. ordering (§6.2) — walk resolutionOrder, flatten in order
  const flat: Record<string, unknown> = {}
  for (const item of doc.resolutionOrder) {
    const ref = item.$ref
    if (ref.startsWith('#/sets/')) {
      const setName = ref.slice('#/sets/'.length)
      const set = doc.sets?.[setName]
      if (!set) {
        warnings.push(`resolution order references unknown set "${setName}"`)
        continue
      }
      flattenSources(set.sources, flat)
    } else if (ref.startsWith('#/modifiers/')) {
      const modName = ref.slice('#/modifiers/'.length)
      const modifier = doc.modifiers?.[modName]
      if (!modifier) {
        warnings.push(`resolution order references unknown modifier "${modName}"`)
        continue
      }
      const inputValue = input[modName] ?? modifier.default
      if (inputValue === undefined) continue
      const contextSources = modifier.contexts[inputValue]
      if (!contextSources) {
        warnings.push(`modifier "${modName}" has no context "${inputValue}"`)
        continue
      }
      flattenSources(contextSources, flat)
    }
  }

  // 3. aliases (§6.3) — resolve {dot.path} references in the flat structure
  resolveAliases(flat, warnings)

  return { tokens: flat, warnings }
}

function flattenSources(sources: TokenSource[], into: Record<string, unknown>): void {
  for (const source of sources) {
    deepMerge(into, source)
  }
}

function deepMerge(into: Record<string, unknown>, from: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(from)) {
    if (key.startsWith('$')) {
      into[key] = value
      continue
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value) &&
        typeof into[key] === 'object' && into[key] !== null && !Array.isArray(into[key]) &&
        !('$value' in (into[key] as object)) && !('$ref' in (into[key] as object))) {
      deepMerge(into[key] as Record<string, unknown>, value as Record<string, unknown>)
    } else {
      // clone — the flat structure must never share references with the
      // document, or later merges would mutate the document's own sources
      into[key] = typeof value === 'object' && value !== null ? deepClone(value) : value
    }
  }
}

const ALIAS_RE = /^\{([^{}]+)\}$/

/** resolves {dot.path} aliases through the flat structure (deep, cycle-safe) */
function resolveAliases(
  node: Record<string, unknown>,
  warnings: string[],
  root: Record<string, unknown> = node,
  seen: Set<string> = new Set()
): void {
  for (const [key, value] of Object.entries(node)) {
    // $value is where aliases live — never skip it; other $-keys are metadata
    if (key.startsWith('$') && key !== '$value') continue
    if (typeof value === 'string' && ALIAS_RE.test(value)) {
      const path = value.slice(1, -1)
      if (seen.has(path)) {
        warnings.push(`circular alias at "${key}" → "${path}"`)
        continue
      }
      const resolved = resolveAliasPath(root, path, new Set([...seen, path]))
      if (resolved !== undefined) {
        node[key] = resolved
      } else {
        warnings.push(`alias "${value}" at "${key}" does not resolve`)
      }
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      resolveAliases(value as Record<string, unknown>, warnings, root, seen)
    }
  }
}

function resolveAliasPath(
  root: Record<string, unknown>,
  path: string,
  seen: Set<string>
): unknown | undefined {
  let current: unknown = root
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
    if (current === undefined) return undefined
  }
  // a token object resolves to its $value (DTCG §6.3 — aliases reference values)
  if (typeof current === 'object' && current !== null && !Array.isArray(current) && '$value' in (current as object)) {
    current = (current as Record<string, unknown>).$value
  }
  if (typeof current === 'string' && ALIAS_RE.test(current)) {
    const target = current.slice(1, -1)
    if (seen.has(target)) return undefined
    return resolveAliasPath(root, target, new Set([...seen, target]))
  }
  return current
}

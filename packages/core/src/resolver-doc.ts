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
import { deepClone } from './clone.ts'

export const RESOLVER_VERSION = '2025.10'

/**
 * inline DTCG tokens — a group object, or a bare `{ $ref: '#/sets/name' }`
 * referencing a declared set (the resolver spec's source-level reference)
 */
export interface TokenSource {
  [name: string]: unknown
}

/** a named set: the axis-independent token layer. Single-mode in figma
 *  terms — a set carries no switchable contexts. */
export interface ResolverSet {
  description?: string
  /** inline DTCG token groups and/or set references (we always inline — no file refs) */
  sources: TokenSource[]
  $extensions?: Record<string, unknown>
}

/** a named modifier (an axis): one context per value, and the resolution
 *  order decides which context's tokens win. Every modifier is an axis in
 *  every target (§4) — nothing is ever frozen to its default. */
export interface ResolverModifier {
  description?: string
  /** context value name → inline DTCG token groups for that context (an empty array is valid) */
  contexts: Record<string, TokenSource[]>
  /** the context selected when an input omits this axis (defaults to the first declared) */
  default?: string
  $extensions?: Record<string, unknown>
}

/** one resolution-order item: a reference to a declared set or modifier */
export type ResolverOrderRef = { $ref: string }

/** the interchange (§3): a DTCG 2025.10 resolver document. This is what
 *  `tokens.json` is — sets and modifiers declare the token structure, the
 *  resolution order declares how layers compose, and every value is
 *  concrete (derivations bake at construct time). Validate with
 *  {@linkcode validateResolverDocument}, flatten per input with
 *  {@linkcode resolve}, render with `outputTargets`. */
export interface ResolverDocument {
  /** the format version — `"2025.10"` */
  version: string
  name?: string
  description?: string
  /** named token groups — the axis-independent layer */
  sets?: Record<string, ResolverSet>
  /** named axes, each with one context per value — the switchable layers */
  modifiers?: Record<string, ResolverModifier>
  /** the composition order: sets and modifiers, in priority order — the
   *  last item whose selected layer defines a path owns that path (§6) */
  resolutionOrder: ResolverOrderRef[]
  /** the DTCG format stamp written by the json target */
  $schema?: string
  /** vendor extensions — the toker profile rides `["dev.toker"]` (§1.1) */
  $extensions?: Record<string, unknown>
}

/** minimal structural validation — the construct guarantees deeper invariants */
export function isResolverDocument(v: unknown): v is ResolverDocument {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false
  const doc = v as ResolverDocument
  return doc.version === RESOLVER_VERSION && Array.isArray(doc.resolutionOrder)
}

const ROOT_KEYS = new Set(['version', 'name', 'description', 'sets', 'modifiers', 'resolutionOrder'])
const SET_KEYS = new Set(['description', 'sources'])
const MODIFIER_KEYS = new Set(['description', 'contexts', 'default'])

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const isSourceArray = (v: unknown, requireNonEmpty: boolean): boolean =>
  Array.isArray(v) &&
  (!requireNonEmpty || v.length > 0) &&
  v.every(s => isPlainObject(s))

/**
 * Structural validation of a resolver document, before construct or resolve.
 * The official format schema covers token trees, not resolver documents;
 * this checks the document-level invariants the official resolver test-suite
 * pins (see the conformance gate): known properties only, at least two
 * contexts per modifier, resolvable acyclic `$ref` sources, and a
 * resolutionOrder of unique declared references. Returns human-readable
 * issues — empty means valid.
 */
export function validateResolverDocument(v: unknown): string[] {
  const issues: string[] = []
  if (!isPlainObject(v)) return ['document must be an object']
  const doc = v as unknown as ResolverDocument

  if (doc.version !== RESOLVER_VERSION) {
    issues.push(`version must be "${RESOLVER_VERSION}", got ${JSON.stringify(doc.version)}`)
  }
  if (!Array.isArray(doc.resolutionOrder)) {
    issues.push('resolutionOrder must be an array')
    return issues
  }
  if (doc.resolutionOrder.length === 0) issues.push('resolutionOrder must not be empty')
  if (doc.sets !== undefined && !isPlainObject(doc.sets)) issues.push('sets must be an object')
  if (doc.modifiers !== undefined && !isPlainObject(doc.modifiers)) issues.push('modifiers must be an object')

  for (const key of Object.keys(doc)) {
    if (!key.startsWith('$') && !ROOT_KEYS.has(key)) issues.push(`root: unknown property "${key}"`)
  }

  const sets = (doc.sets ?? {}) as Record<string, ResolverSet>
  const modifiers = (doc.modifiers ?? {}) as Record<string, ResolverModifier>

  for (const [name, set] of Object.entries(sets)) {
    for (const key of Object.keys(set)) {
      if (!key.startsWith('$') && !SET_KEYS.has(key)) issues.push(`sets.${name}: unknown property "${key}"`)
    }
    if (!isSourceArray(set.sources, true)) {
      issues.push(`sets.${name}: sources must be a non-empty array of token objects`)
    }
  }
  for (const [name, modifier] of Object.entries(modifiers)) {
    for (const key of Object.keys(modifier)) {
      if (!key.startsWith('$') && !MODIFIER_KEYS.has(key)) issues.push(`modifiers.${name}: unknown property "${key}"`)
    }
    const contexts = modifier.contexts
    if (typeof contexts !== 'object' || contexts === null) {
      issues.push(`modifiers.${name}: contexts must be an object`)
      continue
    }
    // the resolver spec requires at least two contexts — variation is the
    // point of a modifier; a single context is a set. Empty context arrays
    // ARE valid (a context may contribute no sources).
    if (Object.keys(contexts).length < 2) {
      issues.push(`modifiers.${name}: contexts must have at least two entries (a single context is a set, not a modifier)`)
    }
    for (const [context, sources] of Object.entries(contexts)) {
      if (!isSourceArray(sources, false)) {
        issues.push(`modifiers.${name}.contexts.${context}: sources must be an array of token objects`)
      }
    }
    const def = modifier.default
    if (def !== undefined && !(def in contexts)) {
      issues.push(`modifiers.${name}: default "${def}" is not a declared context`)
    }
  }

  for (const [i, item] of doc.resolutionOrder.entries()) {
    const ref = (item as ResolverOrderRef)?.$ref
    if (typeof ref !== 'string') {
      if (isPlainObject(item) && ('type' in item || 'sources' in item || 'contexts' in item)) {
        issues.push(`resolutionOrder[${i}]: inline sets/modifiers are not supported — declare a named set/modifier and reference it with { $ref }`)
      } else {
        issues.push(`resolutionOrder[${i}]: must be { $ref }`)
      }
      continue
    }
    if (doc.resolutionOrder.some((other, j) => j < i && (other as ResolverOrderRef)?.$ref === ref)) {
      issues.push(`resolutionOrder[${i}]: "${ref}" appears more than once`)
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

  // source-level $refs must reference a declared set — never a modifier or
  // the resolution order — and the reference graph must be acyclic
  const edges = new Map<string, string[]>()
  const checkSourceRefs = (label: string, from: string | undefined, sources: TokenSource[]): void => {
    if (!Array.isArray(sources)) return
    for (const source of sources) {
      if (!isPlainObject(source) || !('$ref' in source)) continue
      const ref = source.$ref
      if (Object.keys(source).length !== 1 || typeof ref !== 'string') {
        issues.push(`${label}: a $ref source must be exactly { $ref: "#/sets/…" }`)
        continue
      }
      const match = /^#\/sets\/(.+)$/.exec(ref)
      if (match === null || !(match[1] in sets)) {
        issues.push(`${label}: "${ref}" must reference a declared set`)
        continue
      }
      if (from !== undefined) {
        edges.set(from, [...(edges.get(from) ?? []), match[1]])
      }
    }
  }
  for (const [name, set] of Object.entries(sets)) checkSourceRefs(`sets.${name}`, name, set.sources ?? [])
  for (const [name, modifier] of Object.entries(modifiers)) {
    for (const [context, sources] of Object.entries(modifier.contexts ?? {})) {
      checkSourceRefs(`modifiers.${name}.contexts.${context}`, undefined, sources ?? [])
    }
  }
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (name: string, stack: string[]): void => {
    if (state.get(name) === 'done') return
    if (state.get(name) === 'visiting') {
      issues.push(`sets: circular source references — ${[...stack, name].join(' → ')}`)
      return
    }
    state.set(name, 'visiting')
    for (const target of edges.get(name) ?? []) visit(target, [...stack, name])
    state.set(name, 'done')
  }
  for (const name of Object.keys(sets)) visit(name, [])

  return issues
}

/**
 * Expands source-level `$ref`s (a source may reference a declared set — the
 * resolver spec's composition form) into the concrete token groups they
 * stand for. Unresolvable or circular references warn and are skipped —
 * never silently misinterpreted. `seen` seeds the origin so a set's own
 * reference chain cannot re-enter it.
 */
export function expandSources(
  sources: TokenSource[],
  doc: ResolverDocument,
  warnings: string[],
  seen: ReadonlySet<string> = new Set()
): TokenSource[] {
  const out: TokenSource[] = []
  for (const source of sources) {
    if (!isPlainObject(source)) continue
    const ref = source.$ref
    if (Object.keys(source).length === 1 && typeof ref === 'string') {
      const setName = ref.startsWith('#/sets/') ? ref.slice('#/sets/'.length) : undefined
      const set = setName !== undefined ? doc.sets?.[setName] : undefined
      if (set === undefined) {
        warnings.push(`source reference "${ref}" does not resolve to a declared set — skipped`)
        continue
      }
      if (seen.has(ref)) {
        warnings.push(`circular source reference "${ref}" — skipped`)
        continue
      }
      out.push(...expandSources(set.sources, doc, warnings, new Set([...seen, ref])))
      continue
    }
    out.push(source)
  }
  return out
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
      flattenSources(set.sources, ref, doc, warnings, flat)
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
      flattenSources(contextSources, ref, doc, warnings, flat)
    }
  }

  // 3. aliases (§6.3) — resolve {dot.path} references in the flat structure
  resolveAliases(flat, warnings)

  return { tokens: flat, warnings }
}

function flattenSources(
  sources: TokenSource[],
  origin: string,
  doc: ResolverDocument,
  warnings: string[],
  into: Record<string, unknown>
): void {
  for (const source of expandSources(sources, doc, warnings, new Set([origin]))) {
    deepMerge(into, source)
  }
}

function deepMerge(into: Record<string, unknown>, from: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(from)) {
    if (key.startsWith('$')) {
      // $root is a reserved TOKEN name (format §6.2) — it merges as a token
      // at its group path; other $-keys are properties
      into[key] = typeof value === 'object' && value !== null ? deepClone(value) : value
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
    // $value is where aliases live — never skip it; $root is a token (its
    // subtree carries aliases); other $-keys are metadata
    if (key.startsWith('$') && key !== '$value' && key !== '$root') continue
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

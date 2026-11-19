import type { SchemaCollection, SchemaDefinition, SchemaValue } from './schema-definition'
import type { TokenTree, TokenValue } from './types'
import shadcnDefinition from '../schema/shadcn.schema.json'

export interface ConstructData {
  /**
   * scheme name → step values, positionally paired with the definition's
   * steps. when the definition declares `variants`, each scheme supplies
   * {variant: colors} instead.
   */
  schemes: Record<string, string[] | Record<string, string[]>>
  /** role → scheme name, binding the `{role}` path templates */
  roles: Record<string, string>
}

export interface ConstructResult {
  tree: TokenTree
  issues: string[]
}

type Node = { [key: string]: unknown }

const TYPE_KEYWORDS = new Set(['color', 'number', 'string', 'boolean'])
const ROLE_TEMPLATE = /\{([^}]+)\}/g
const WILDCARD = '{*}'
const ROLE_STAR = '*'
/** removed form — rejected with a targeted issue instead of silent misbehaviour */
const LEGACY_ROLE_WILDCARD = '{@}'
const HEX_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

function isRef(value: unknown): value is { $ref: string } {
  return typeof value === 'object' && value !== null && '$ref' in value
}

function isTypeKeyword(value: unknown): value is string {
  return typeof value === 'string' && TYPE_KEYWORDS.has(value)
}

function isModeMap(value: unknown): value is Record<string, SchemaValue> {
  return typeof value === 'object' && value !== null && !('$ref' in value) && !Array.isArray(value)
}

function resolveRoleTemplates(path: string, roles: Record<string, string>): string {
  return path.replace(ROLE_TEMPLATE, (_, role: string) => roles[role] ?? `{${role}}`)
}

function descriptorHasWildcard(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  if ('$ref' in value) return (value as { $ref: string }).$ref.includes(ROLE_STAR)
  return Object.values(value).some(inner => descriptorHasWildcard(inner))
}

/**
 * replaces the wildcards deep through refs and maps: a bare * becomes the
 * role name (paths to the wildcard-generated tokens, which are named after
 * the role) and the brace-wrapped {*} becomes the role's bound scheme name
 * (paths into the schemes collection). the braces are substituted first —
 * they protect the scheme from the bare-* pass.
 */
function substituteWildcard(value: unknown, role: string, roles: Record<string, string>): unknown {
  if (typeof value !== 'object' || value === null) return value
  if ('$ref' in value) {
    const resolved = (value as { $ref: string }).$ref
      .replaceAll(WILDCARD, roles[role] ?? role)
      .replaceAll(ROLE_STAR, role)
    return { $ref: resolved }
  }
  const out: Node = {}
  for (const [key, inner] of Object.entries(value)) {
    out[key] = substituteWildcard(inner, role, roles)
  }
  return out
}

function collectNamedRoles(value: SchemaValue, roles: Set<string>, skip: string | null, issues?: string[]): void {
  if (typeof value !== 'object' || value === null) return
  if ('$ref' in value) {
    for (const match of (value.$ref as string).matchAll(ROLE_TEMPLATE)) {
      if (match[1] === '@') {
        if (issues) issues.push('"{@}" is no longer supported — a bare * stands for the role name')
        continue
      }
      if (match[1] !== '*' && match[1] !== skip) roles.add(match[1])
    }
    return
  }
  for (const inner of Object.values(value)) collectNamedRoles(inner as SchemaValue, roles, skip)
}

/**
 * a specific key is a FAMILY token when it matches a wildcard pattern and
 * the {*} segment is one of the definition's declared roles — its role is
 * optional (the token skips when the role is unbound) and its value may
 * use {*} as the role's bound scheme.
 */
function isWildcardKey(key: string): boolean {
  return key.includes('*')
}

/** both wildcards stand for the role in a key — {*} first, the braces
 * protect it from the bare-* pass */
function expandWildcardKey(key: string, role: string, roles: Record<string, string>): string {
  return key.replaceAll(WILDCARD, roles[role] ?? role).replaceAll(ROLE_STAR, role)
}

function familyRoleForKey(key: string, patterns: string[], declared: string[]): string | null {
  for (const pattern of patterns) {
    for (const wildcard of [WILDCARD, ROLE_STAR]) {
      const marker = pattern.indexOf(wildcard)
      if (marker < 0) continue
      const before = pattern.slice(0, marker)
      const after = pattern.slice(marker + wildcard.length)
      if (key.startsWith(before) && key.endsWith(after)) {
        const segment = key.slice(before.length, key.length - after.length)
        if (segment && !segment.includes('/') && declared.includes(segment)) return segment
      }
    }
  }
  return null
}

/** the roles the definition requires: only those referenced by named
 * {role} templates in PLAIN tokens — family tokens' own roles are optional */
export function definitionRoleSplit(definition: SchemaDefinition): { required: string[]; optional: string[] } {
  const required = new Set<string>()
  const declared = definition.roles ?? []
  for (const collection of Object.values(definition.collections)) {
    const entries = Object.entries(collection).filter(([k]) => k !== 'modes' && k !== 'schemes')
    const patterns = entries.map(([k]) => k).filter(k => isWildcardKey(k))
    for (const [key, descriptor] of entries) {
      if (key.includes(WILDCARD)) continue
      collectNamedRoles(descriptor as SchemaValue, required, familyRoleForKey(key, patterns, declared))
    }
  }
  const optional = declared.filter(role => !required.has(role))
  return { required: [...required].sort(), optional: [...new Set(optional)].sort() }
}

export function construct(definition: SchemaDefinition, data: ConstructData): ConstructResult {
  const issues: string[] = []
  const tree: Node = {}

  // the wildcard enumerates every bound role — user-added roles included
  const expansionRoles = Object.keys(data.roles)
  for (const role of expansionRoles) {
    if (role.includes('*')) {
      issues.push(`role "${role}" must not contain "*" — it collides with the ${WILDCARD} template`)
    }
  }

  const schemeNames = Object.keys(data.schemes)
  for (const scheme of schemeNames) {
    if (scheme.includes('*')) {
      issues.push(`scheme "${scheme}" must not contain "*" — it collides with the ${WILDCARD} template`)
    }
  }

  const declaredRoles = definition.roles ?? []
  for (const role of definitionRoleSplit(definition).required) {
    if (!(role in data.roles)) issues.push(`role "{${role}}" has no binding — add it to the roles`)
  }
  for (const collection of Object.values(definition.collections)) {
    for (const [key, descriptor] of Object.entries(collection)) {
      if (key === 'modes' || key === 'schemes') continue
      collectNamedRoles(descriptor as SchemaValue, new Set(), null, issues)
    }
  }
  for (const [role, scheme] of Object.entries(data.roles)) {
    if (!(scheme in data.schemes)) {
      issues.push(`role "${role}" is bound to "${scheme}" — no such scheme in the color schemes`)
    }
  }

  function walkShape(node: Node, path: string[], modes: string[], out: Node): void {
    const entries = Object.entries(node)
    const patterns = entries.map(([k]) => k).filter(k => isWildcardKey(k))

    // wildcards expand first — specific keys are applied afterwards and win
    for (const [key, descriptor] of entries) {
      if (!isWildcardKey(key)) continue
      for (const role of expansionRoles) {
        applyEntry(expandWildcardKey(key, role, data.roles), substituteWildcard(descriptor, role, data.roles), path, modes, out)
      }
    }

    for (const [key, descriptor] of entries) {
      if (isWildcardKey(key)) continue
      const label = [...path, key].join('/')
      if (key.includes(LEGACY_ROLE_WILDCARD)) {
        issues.push(`${label}: "{@}" is no longer supported — a bare * stands for the role name`)
        continue
      }
      // family tokens skip silently when their role is unbound — the same
      // semantic as the wildcard expansions they override
      const familyRole = familyRoleForKey(key, patterns, declaredRoles)
      if (familyRole !== null && !(familyRole in data.roles)) continue
      // a * mode key expands one value per data scheme — a legitimate
      // wildcard form, routed before the stray-wildcard check
      if (isModeMap(descriptor) && Object.keys(descriptor).includes('*')) {
        applyEntry(key, descriptor, path, modes, out)
        continue
      }
      if (descriptorHasWildcard(descriptor)) {
        issues.push(`${label}: a "*" in a value requires a "*" in the key — one token cannot expand into many`)
        continue
      }
      applyEntry(key, descriptor, path, modes, out)
    }
  }

  function applyEntry(key: string, descriptor: unknown, path: string[], modes: string[], out: Node): void {
    const nextPath = [...path, key]
    const label = nextPath.join('/')
    if (typeof descriptor === 'string' && isTypeKeyword(descriptor)) {
      issues.push(`${label}: "${descriptor}" needs a value from project data — not supported by this data shape`)
      return
    }
    if (isRef(descriptor)) {
      const unresolved = descriptor.$ref
      for (const match of unresolved.matchAll(ROLE_TEMPLATE)) {
        if (match[1] === '@') {
          issues.push(`${label}: "{@}" is no longer supported — a bare * stands for the role name`)
          continue
        }
        if (match[1] !== '*' && !(match[1] in data.roles)) {
          issues.push(`${label}: template {${match[1]}} has no binding`)
        }
      }
      const resolved = resolveRoleTemplates(unresolved, data.roles)
      ;(out as Node)[key] = { $path: resolved }
      return
    }
    if (isModeMap(descriptor) && Object.keys(descriptor).includes('*')) {
      // a * mode key expands one value per data scheme — the bare * in the
      // value stands for the scheme's own name, so the collection's modes
      // are the data's scheme names
      const nested: Node = {}
      for (const scheme of schemeNames) {
        if (isRef(descriptor['*'])) {
          const resolved = resolveRoleTemplates(
            (descriptor['*'] as { $ref: string }).$ref,
            data.roles
          ).replaceAll(ROLE_STAR, scheme)
          nested[scheme] = { $path: resolved }
        } else {
          nested[scheme] = descriptor['*'] as TokenValue
        }
      }
      ;(out as Node)[key] = nested
      return
    }
    if (isModeMap(descriptor)) {
      const keys = Object.keys(descriptor)
      // an object is a per-mode value map only when every key belongs to
      // the collection's modes — anything else is a nested group
      const allModes = keys.length > 0 && keys.every(k => modes.includes(k))
      const nested: Node = {}
      walkShape(descriptor as Node, nextPath, modes, nested)
      ;(out as Node)[key] = nested
      return
    }
    ;(out as Node)[key] = descriptor as TokenValue
  }

  for (const [name, collection] of Object.entries(definition.collections)) {
    const shapeEntries = Object.entries(collection).filter(([k]) => k !== 'modes' && k !== 'schemes')
    const hasSchemeModes = shapeEntries.some(
      ([, v]) => isModeMap(v) && Object.keys(v as Node).includes('*')
    )
    const modes = collection.modes ?? (hasSchemeModes ? [...schemeNames] : ['Default'])
    const node: Node = { modes: [...modes] }
    if (collection.schemes) {
      const schemes = collection.schemes
      const stepKeys = [...schemes.steps, ...(schemes.alphaSteps ?? [])].map(String)
      if (schemeNames.length === 0) {
        issues.push('no color schemes provided')
      }
      for (const scheme of schemeNames) {
        const supplied = data.schemes[scheme]
        if (schemes.variants) {
          if (Array.isArray(supplied) || typeof supplied !== 'object' || supplied === null) {
            issues.push(
              `scheme "${scheme}" must supply one palette per variant — {${schemes.variants.join(', ')}}`
            )
            continue
          }
          for (const variant of schemes.variants) {
            const values = (supplied as Record<string, string[]>)[variant]
            if (!values) {
              issues.push(`scheme "${scheme}" is missing the "${variant}" palette`)
              continue
            }
            validatePalette(scheme, `${variant}`, values, stepKeys, issues)
            node[`${scheme}-${variant}`] = groupFrom(schemes.steps, schemes.alphaSteps, values)
          }
        } else {
          if (!Array.isArray(supplied)) {
            issues.push(`scheme "${scheme}" must be an array of colors`)
            continue
          }
          validatePalette(scheme, '', supplied, stepKeys, issues)
          node[scheme] = groupFrom(schemes.steps, schemes.alphaSteps, supplied)
        }
      }
    }
    const shape: Node = {}
    for (const [key, descriptor] of shapeEntries) {
      shape[key] = descriptor
    }
    walkShape(shape, [name], modes, node)
    tree[name] = node
  }

  function validatePalette(scheme: string, variant: string, values: string[], stepKeys: string[], into: string[]): void {
    const label = variant ? `${scheme} (${variant})` : scheme
    for (const value of values) {
      if (typeof value !== 'string' || !HEX_RE.test(value)) {
        into.push(`scheme "${label}" has a value that is not a 6- or 8-digit hex: ${JSON.stringify(value)}`)
      }
    }
    if (values.length !== stepKeys.length) {
      into.push(
        `scheme "${label}" has ${values.length} colors but the schema defines ${stepKeys.length} steps — supply one value per step: [${stepKeys.join(', ')}]`
      )
    }
  }

  function groupFrom(steps: Array<string | number>, alphaSteps: Array<string | number> | undefined, values: string[]): Node {
    const group: Node = {}
    const keys = [...steps, ...(alphaSteps ?? [])].map(String)
    keys.forEach((key, i) => {
      group[key] = values[i]
    })
    return group
  }

  // validate that every produced reference resolves to an existing node
  function resolveNode(node: unknown, path: string[]): unknown {
    let current = node
    for (const segment of path) {
      if (typeof current !== 'object' || current === null) return undefined
      current = (current as Node)[segment]
      if (current === undefined) return undefined
    }
    return current
  }
  for (const [collectionName, collectionNode] of Object.entries(tree)) {
    for (const [key, value] of Object.entries(collectionNode as Node)) {
      if (typeof value === 'object' && value !== null && '$path' in value) {
        if (resolveNode(tree, (value as { $path: string }).$path.split('/')) === undefined) {
          issues.push(`${collectionName}/${key}: reference "${(value as { $path: string }).$path}" resolves to nothing`)
        }
      }
    }
  }

  return { tree: tree as TokenTree, issues }
}

export function constructShadcn(data: ConstructData): ConstructResult {
  return construct(shadcnDefinition as unknown as SchemaDefinition, data)
}

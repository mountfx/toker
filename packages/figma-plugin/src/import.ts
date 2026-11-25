import { EXT_KEY, extOf, expandSources, isColorValue, remToPx, type Color, type ResolverDocument, type TokenValue } from '@toker/core'
import { serializeDescription, parseDescription } from './descriptions'
import type { FigmaVarType } from './figma-types'

/**
 * DTCG resolver document → figma variables.
 *
 * Each set → a figma collection with Default mode.
 * Each modifier → a figma collection with the context values as modes.
 * Token values → variable values (aliases resolved through figma's system).
 */

export interface ImportPlan {
  collections: { name: string; modes: string[]; variables: ImportedVariable[] }[]
  warnings: string[]
}

export interface ImportedVariable {
  name: string
  type: FigmaVarType
  /** per-mode values, keyed by mode name (for modifiers) or 'Default' (for sets) */
  values: Record<string, ImportValue>
  description?: string
}

export type ImportValue =
  | { kind: 'alias'; path: string; alpha?: number | string }
  | { kind: 'literal'; value: number | string | boolean | Color }

/** walks a resolver document and produces an import plan */
export function planImport(doc: ResolverDocument): ImportPlan {
  const warnings: string[] = []
  const collections: ImportPlan['collections'] = []

  for (const [setName, set] of Object.entries(doc.sets ?? {})) {
    // collections cannot carry descriptions (no VariableCollection.description
    // in the plugin API) — the set's own description is dropped with a warning
    if (typeof set.description === 'string') {
      warnings.push(`${setName}: collection descriptions are not supported by figma variables — dropped`)
    }
    const variables: ImportedVariable[] = []
    for (const source of expandSources(set.sources, doc, warnings, new Set([`#/sets/${setName}`]))) {
      walkSource(source, [], setName, 'Default', variables, warnings)
    }
    collections.push({ name: setName, modes: ['Default'], variables })
  }

  for (const [modName, modifier] of Object.entries(doc.modifiers ?? {})) {
    if (typeof modifier.description === 'string') {
      warnings.push(`${modName}: collection descriptions are not supported by figma variables — dropped`)
    }
    const modeNames = Object.keys(modifier.contexts)
    if (modeNames.length === 0) {
      warnings.push(`${modName}: modifier has no contexts — skipped`)
      continue
    }
    const variables: ImportedVariable[] = []
    const byName = new Map<string, ImportedVariable>()
    for (const [contextKey, sources] of Object.entries(modifier.contexts)) {
      for (const source of expandSources(sources, doc, warnings, new Set([`#/modifiers/${modName}`]))) {
        const contextVars: ImportedVariable[] = []
        walkSource(source, [], modName, contextKey, contextVars, warnings)
        for (const v of contextVars) {
          const existing = byName.get(v.name)
          if (existing === undefined) {
            byName.set(v.name, v)
          } else {
            existing.values[contextKey] = v.values[contextKey]
          }
        }
      }
    }
    variables.push(...byName.values())
    collections.push({ name: modName, modes: modeNames, variables })
  }

  // figma aliases bind by (collection, variable) names, but document aliases
  // reference flat semantic paths — resolve each alias through the flat index
  const flatIndex = new Map<string, { collection: string; name: string }>()
  for (const collection of collections) {
    for (const variable of collection.variables) {
      const key = variable.name
      const existing = flatIndex.get(key)
      if (existing !== undefined && existing.collection !== collection.name) {
        warnings.push(`${key}: flat path exists in both "${existing.collection}" and "${collection.name}" — aliases resolve to "${existing.collection}"`)
        continue
      }
      flatIndex.set(key, { collection: collection.name, name: variable.name })
    }
  }
  const resolvePath = (path: string): { collection: string; name: string } | undefined =>
    // a $root group's base variable is named after the group path — the
    // document alias {radius.$root} resolves to that variable
    flatIndex.get(path) ?? (path.endsWith('/$root') ? flatIndex.get(path.slice(0, -'/$root'.length)) : undefined)
  for (const collection of collections) {
    for (const variable of collection.variables) {
      for (const value of Object.values(variable.values)) {
        if (value.kind !== 'alias') continue
        const target = resolvePath(value.path)
        if (target === undefined) {
          warnings.push(`${collection.name}/${variable.name}: alias "${value.path}" does not resolve to a planned variable — left as a path`)
          continue
        }
        value.path = `${target.collection}/${target.name}`
        // composed alpha references resolve through the same index
        if (typeof value.alpha === 'string') {
          const alphaTarget = flatIndex.get(value.alpha)
          if (alphaTarget !== undefined) value.alpha = `${alphaTarget.collection}/${alphaTarget.name}`
        }
      }
    }
  }

  // figma lists collections alphabetically — natural sort keeps A2 < A10
  collections.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  return { collections, warnings }
}

function walkSource(
  source: Record<string, unknown>,
  prefix: string[],
  collectionName: string,
  modeName: string,
  out: ImportedVariable[],
  warnings: string[]
): void {
  for (const [key, value] of Object.entries(source)) {
    // $root is a reserved token name (format §6.2) — the group's base value;
    // its figma variable is named after the group path itself
    if (key.startsWith('$') && key !== '$root') continue
    const isRootToken = key === '$root'
    const name = isRootToken ? prefix.join('/') : [...prefix, key].join('/')
    if (isRootToken && name === '') {
      warnings.push(`${collectionName}: $root at the set root has no group path — skipped`)
      continue
    }
    const label = `${collectionName}/${name}`
    if (isTokenNode(value)) {
      out.push(tokenToVariable(name, value as Record<string, unknown>, modeName, warnings, label))
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      // group-level $type inheritance is not representable — figma variables
      // type per variable, so inherited tokens type by their value's shape
      if (typeof (value as Record<string, unknown>).$type === 'string') {
        warnings.push(`${label}: group carries $type — token type inheritance is not representable in figma variables; tokens type by their value's shape`)
      }
      walkSource(value as Record<string, unknown>, [...prefix, key], collectionName, modeName, out, warnings)
    }
  }
}

function isTokenNode(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && '$value' in v
}

/** figma variables cannot faithfully represent these composite token types */
const UNREPRESENTABLE_TYPES = new Set(['composite', 'border', 'shadow', 'gradient', 'transition', 'strokeStyle', 'typography'])

function tokenToVariable(
  name: string,
  token: Record<string, unknown>,
  modeName: string,
  warnings: string[],
  label: string
): ImportedVariable {
  const declaredType = String(token.$type ?? 'string')
  if (UNREPRESENTABLE_TYPES.has(declaredType)) {
    warnings.push(`${label}: $type "${declaredType}" is not representable in figma variables — exported as a string`)
  }
  const type = treeTypeToFigma(declaredType)
  const value = toImportValue(token.$value, extOf(token), warnings, label)
  // provenance rides the description (§5.2): whatever the token's own
  // description carried — plus the unit, which figma cannot store for a
  // dimension (rem is written as its px equivalent, px verbatim)
  const parsed = parseDescription(typeof token.$description === 'string' ? token.$description : undefined)
  const provenance: Record<string, unknown> = { ...parsed.provenance }
  const dimensionValue = token.$value as { unit?: unknown }
  if (declaredType === 'dimension' && typeof dimensionValue === 'object' && dimensionValue !== null && 'unit' in dimensionValue) {
    provenance.unit = dimensionValue.unit
  }
  const description =
    Object.keys(provenance).length > 0 || parsed.description !== undefined
      ? serializeDescription(provenance, parsed.description)
      : undefined
  return { name, type, values: { [modeName]: value }, ...(description !== undefined ? { description } : {}) }
}

/** a literal color whose components are a pointer, not an array */
function isComposedRef(v: unknown): boolean {
  if (typeof v !== 'object' || v === null || !('colorSpace' in v)) return false
  const components = (v as unknown as { components?: unknown }).components
  return typeof components === 'object' && components !== null && !Array.isArray(components)
}

/** '#/Color/bg/$value/components' → 'Color/bg' (the token the pointer references) */
function pointerToAliasPath(ref: string): string | undefined {
  const m = /^#\/(.+)\/(?:\$value)(?:\/components)?$/.exec(ref)
  if (m === null) return undefined
  return m[1]
}

interface ImportAlias { kind: 'alias'; path: string; alpha?: number | string }
interface ImportLiteral { kind: 'literal'; value: number | string | boolean | Color }

/** a composed DTCG color: colorSpace + components (pointer or array) + alpha */
function isComposedColor(v: unknown): v is { colorSpace: string; components: unknown; alpha?: unknown } {
  return typeof v === 'object' && v !== null && 'colorSpace' in v && 'components' in v
}

function toImportValue(value: unknown, ext: ReturnType<typeof extOf>, warnings: string[], label: string): ImportValue {
  if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
    const alias: ImportAlias = { kind: 'alias', path: value.slice(1, -1).split('.').join('/') }
    if (ext?.alpha !== undefined) alias.alpha = ext.alpha
    return alias
  }
  if (isColorValue(value) && !isComposedRef(value)) return { kind: 'literal', value }
  if (isComposedColor(value) && isComposedRef(value)) {
    // components reference another token — figma binds the alias, alpha rides along
    const ref = (value.components as { $ref: string }).$ref
    const path = pointerToAliasPath(ref)
    if (path === undefined) {
      warnings.push(`${label}: composed components pointer "${ref}" is not a token reference — exported as-is`)
      return { kind: 'literal', value: value as unknown as Color }
    }
    const alias: ImportAlias = { kind: 'alias', path }
    if (typeof value.alpha === 'number') alias.alpha = value.alpha
    else if (typeof value.alpha === 'object' && value.alpha !== null && '$ref' in (value.alpha as object)) {
      const alphaPath = pointerToAliasPath((value.alpha as { $ref: string }).$ref)
      if (alphaPath !== undefined) alias.alpha = alphaPath
      else warnings.push(`${label}: composed alpha pointer is not a token reference — dropped`)
    }
    return alias
  }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    // figma number variables are unitless and interpreted as px — rem
    // converts to its px equivalent at the figma boundary; px passes through
    const v = value as { value: number; unit: string }
    return { kind: 'literal', value: v.unit === 'rem' ? remToPx(v.value) : v.value }
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return { kind: 'literal', value }
  }
  if (Array.isArray(value)) {
    if (value.every(v => typeof v === 'number' || typeof v === 'string')) {
      // cubicBezier tuples and fontFamily fallback arrays join cleanly
      return { kind: 'literal', value: value.join(', ') }
    }
    warnings.push(`${label}: unsupported value type — arrays (gradients, composites) are not representable in figma variables; exported as a string`)
    return { kind: 'literal', value: value.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ') }
  }
  warnings.push(`${label}: unsupported value type — exported as a string`)
  return { kind: 'literal', value: JSON.stringify(value) }
}

function treeTypeToFigma(type: string): FigmaVarType {
  switch (type) {
    case 'color': return 'COLOR'
    case 'dimension': case 'number': case 'fontWeight': return 'FLOAT'
    case 'boolean': return 'BOOLEAN'
    default: return 'STRING'
  }
}

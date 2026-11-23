import { colorRefSegments, extOf, isAliasString, isColorAliasValue, isPointerRefValue, isTreeToken, tokenRefSegments, type Color, type Tree, type TreeToken } from '@token-schema/core'
import type { FigmaVarType } from './figma-types'

/**
 * DTCG tree → import plan. Collections come from the top-level groups, modes
 * from the tree metadata, per-mode values from mode-map groups, aliases from
 * `{dot.path}` strings and composed colors from property-level component
 * references. Provenance
 * and descriptions ride back into Figma's description fields.
 */

export interface ImportAlias {
  kind: 'alias'
  /** figma alias path, segments joined with '/' */
  path: string
  /** composed-color alpha override: 0–1 fraction, or the figma path of a numeric token */
  alpha?: number | string
}

export interface ImportLiteral {
  kind: 'literal'
  value: number | string | boolean | Color
}

export type ImportValue = ImportAlias | ImportLiteral

export interface ImportVariable {
  /** figma variable name, name segments joined with '/' */
  name: string
  type: FigmaVarType
  /** complete per-mode values, keyed by the collection's mode names */
  values: Record<string, ImportValue>
  description?: string
  /** derivation provenance for the description field (alpha/offset stay figma-native) */
  provenance?: Record<string, unknown>
}

export interface ImportCollection {
  name: string
  modes: string[]
  variables: ImportVariable[]
}

export interface ImportPlan {
  collections: ImportCollection[]
  warnings: string[]
}

/** natural ordering: digit chunks numerically, digits before letters (unchanged from v1) */
export function compareNatural(a: string, b: string): number {
  const ca = a.match(/\d+|\D+/g) ?? []
  const cb = b.match(/\d+|\D+/g) ?? []
  for (let i = 0; i < Math.max(ca.length, cb.length); i++) {
    const x = ca[i] ?? ''
    const y = cb[i] ?? ''
    if (x === y) continue
    const numX = /^\d/.test(x)
    const numY = /^\d/.test(y)
    if (numX && numY) {
      const diff = Number(x) - Number(y)
      if (diff !== 0) return diff < 0 ? -1 : 1
      return x < y ? -1 : 1
    }
    if (numX !== numY) return numX ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

const TYPE_MAP: Record<string, FigmaVarType> = {
  color: 'COLOR',
  dimension: 'FLOAT',
  number: 'FLOAT',
  fontWeight: 'FLOAT',
  boolean: 'BOOLEAN',
  string: 'STRING',
  fontFamily: 'STRING'
}

function treeTypeToFigma(type: string): FigmaVarType {
  return TYPE_MAP[type] ?? 'STRING'
}

function dotToFigmaPath(dotPath: string): string {
  return dotPath.split('.').join('/')
}

function toImportValue(token: TreeToken, warnings: string[], label: string): ImportValue {
  const ext = extOf(token)
  const value = token.$value
  if (isColorAliasValue(value)) {
    // composed color: the components pointer addresses the aliased token
    const segments = colorRefSegments(value.components.$ref)
    if (segments === undefined) {
      warnings.push(`${label}: invalid components pointer "${value.components.$ref}" — variable stays unset`)
      return { kind: 'literal', value: '' }
    }
    const alias: ImportAlias = { kind: 'alias', path: segments.join('/') }
    if (value.alpha !== undefined) {
      if (typeof value.alpha === 'number') {
        alias.alpha = value.alpha
      } else {
        const alphaSegments = tokenRefSegments(value.alpha.$ref)
        if (alphaSegments === undefined) {
          warnings.push(`${label}: invalid alpha pointer "${value.alpha.$ref}" — emitted without alpha`)
        } else {
          alias.alpha = alphaSegments.join('/')
        }
      }
    }
    return alias
  }
  if (isPointerRefValue(value)) {
    // token-level JSON Pointer reference (DTCG §7.1.2) — read-side support
    const segments = tokenRefSegments(value.$ref)
    if (segments === undefined) {
      warnings.push(`${label}: invalid pointer "${value.$ref}" — variable stays unset`)
      return { kind: 'literal', value: '' }
    }
    return { kind: 'alias', path: segments.join('/') }
  }
  if (isAliasString(value)) {
    const alias: ImportAlias = { kind: 'alias', path: dotToFigmaPath((value as string).trim().slice(1, -1)) }
    if (ext?.offset !== undefined) {
      warnings.push(`${label}: offsets are not representable in figma variables — dropped`)
    }
    return alias
  }
  if (typeof value === 'object' && value !== null && 'colorSpace' in value) {
    return { kind: 'literal', value: value as Color }
  }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    return { kind: 'literal', value: (value as { value: number }).value }
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return { kind: 'literal', value }
  }
  if (Array.isArray(value)) {
    return { kind: 'literal', value: value.join(', ') }
  }
  warnings.push(`${label}: unsupported value — becomes an unset variable`)
  return { kind: 'literal', value: '' }
}

export function planImport(tree: Tree): ImportPlan {
  const warnings: string[] = []
  const collections: ImportCollection[] = []

  for (const [collectionKey, collection] of Object.entries(tree)) {
    if (collectionKey.startsWith('$')) continue
    const ext = extOf(collection)
    const rawModes = ext?.modes
    const modes =
      Array.isArray(rawModes) && rawModes.every(m => typeof m === 'string') && rawModes.length > 0
        ? rawModes
        : ['Default']
    if (!Array.isArray(rawModes)) {
      warnings.push(`${collectionKey}: no "modes" metadata — single-mode collection assumed ("Default")`)
    }
    const variables: ImportVariable[] = []
    walk(collection, collectionKey, [], modes, variables, warnings)
    // collection-level descriptions/metadata cannot persist — the plugin API
    // exposes no VariableCollection.description; targets degrade gracefully
    // (modes come from figma natively, suffix axes are inherent in the names)
    if (collection.$description !== undefined) {
      warnings.push(`${collectionKey}: collection descriptions are not supported by the figma API — dropped ("${collection.$description}")`)
    }
    collections.push({ name: collectionKey, modes, variables })
  }

  collections.sort((a, b) => compareNatural(a.name, b.name))
  for (const collection of collections) {
    collection.variables.sort((a, b) => compareNatural(a.name, b.name))
  }

  return { collections, warnings }
}

function walk(
  group: Record<string, unknown>,
  collectionKey: string,
  prefix: string[],
  modes: string[],
  out: ImportVariable[],
  warnings: string[]
): void {
  for (const [key, child] of Object.entries(group)) {
    if (key.startsWith('$')) continue
    const name = [...prefix, key].join('/')
    const label = `${collectionKey}/${name}`
    if (isTreeToken(child)) {
      const token = child as TreeToken
      const single = toImportValue(token, warnings, label)
      const values: Record<string, ImportValue> = {}
      for (const mode of modes) values[mode] = single
      const tokenExt = extOf(token)
      const provenance = tokenExt === undefined
        ? undefined
        : Object.fromEntries(Object.entries(tokenExt).filter(([k]) => k !== 'offset'))
      out.push({
        name,
        type: treeTypeToFigma(token.$type),
        values,
        ...(token.$description !== undefined ? { description: token.$description } : {}),
        ...(provenance !== undefined && Object.keys(provenance).length > 0 ? { provenance } : {})
      })
      continue
    }
    const ext = extOf(child)
    if (ext?.modeMap === true) {
      // per-mode values keyed by the collection's mode names
      const values: Record<string, ImportValue> = {}
      for (const mode of modes) {
        const modeToken = (child as Record<string, unknown>)[mode]
        if (isTreeToken(modeToken)) {
          values[mode] = toImportValue(modeToken as TreeToken, warnings, `${label} (${mode})`)
        } else {
          warnings.push(`${label}: no value for mode "${mode}" — the variable stays unset there`)
        }
      }
      const first = (Object.values(child as Record<string, unknown>).find(isTreeToken) ?? undefined) as TreeToken | undefined
      out.push({
        name,
        type: treeTypeToFigma(first?.$type ?? 'string'),
        values,
        ...(first?.$description !== undefined ? { description: first.$description } : {})
      })
      continue
    }
    if (typeof child === 'object' && child !== null) {
      if (Object.keys(child).filter(k => !k.startsWith('$')).length === 0) {
        warnings.push(`${label}: empty group, skipped`)
        continue
      }
      walk(child as Record<string, unknown>, collectionKey, [...prefix, key], modes, out, warnings)
    } else {
      warnings.push(`${label}: unsupported value type, skipped`)
    }
  }
}

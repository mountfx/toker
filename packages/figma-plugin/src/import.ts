import type { TokenRef, TokenTree, TokenValue } from '@token-schema/core'
import type { FigmaVarType } from './figma-types'

export interface ImportVariable {
  /** figma variable name, name segments joined by '/' */
  name: string
  type: FigmaVarType
  /** complete per-mode values, keyed by the collection's mode names */
  values: Record<string, TokenValue>
}

export interface ImportCollection {
  /** the tree's top-level key, used as the figma collection name */
  name: string
  modes: string[]
  variables: ImportVariable[]
}

export interface ImportPlan {
  collections: ImportCollection[]
  warnings: string[]
}

type Node = { [key: string]: unknown }

const HEX_RE = /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3}([0-9a-fA-F]{2})?)?$/

function isPlainObject(v: unknown): v is Node {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isTokenLeaf(v: unknown): v is TokenValue {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return true
  return isPlainObject(v) && '$path' in v
}

function isRefValue(v: unknown): v is TokenRef {
  return isPlainObject(v) && '$path' in v
}

void isRefValue

/**
 * deterministic import ordering: digit chunks compare numerically (50 before
 * 100), non-digit chunks lexically, digits before letters. numeric ties fall
 * back to lexical order ('50' vs '050').
 */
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

function compareVariableName(a: string, b: string): number {
  const as = a.split('/')
  const bs = b.split('/')
  for (let i = 0; i < Math.max(as.length, bs.length); i++) {
    const cmp = compareNatural(as[i] ?? '', bs[i] ?? '')
    if (cmp !== 0) return cmp
  }
  return 0
}

export function planImport(tree: TokenTree): ImportPlan {
  const warnings: string[] = []
  const collections: ImportCollection[] = []

  for (const [collectionKey, rawNode] of Object.entries(tree)) {
    if (!isPlainObject(rawNode)) {
      warnings.push(`${collectionKey}: top-level value is not a group, skipped`)
      continue
    }
    const node = rawNode as Node
    const rawModes = node.modes
    let modeNames: string[]
    if (Array.isArray(rawModes) && rawModes.every(m => typeof m === 'string') && rawModes.length > 0) {
      modeNames = rawModes as string[]
    } else {
      warnings.push(`${collectionKey}: no "modes" metadata — single-mode collection assumed ("Default")`)
      modeNames = ['Default']
    }
    const variables: ImportVariable[] = []
    walk(node, [], collectionKey, modeNames, tree, warnings, variables)
    collections.push({ name: collectionKey, modes: modeNames, variables })
  }

  collections.sort((a, b) => compareNatural(a.name, b.name))
  for (const collection of collections) {
    collection.variables.sort((a, b) => compareVariableName(a.name, b.name))
  }

  return { collections, warnings }
}

function walk(
  node: Node,
  prefix: string[],
  collectionKey: string,
  modeNames: string[],
  tree: TokenTree,
  warnings: string[],
  out: ImportVariable[]
): void {
  for (const [key, value] of Object.entries(node)) {
    if (key === 'description' && typeof value === 'string') continue
    if (key === 'modes' && prefix.length === 0 && Array.isArray(value)) continue
    const label = [...prefix, key].join('/')
    if (isTokenLeaf(value)) {
      out.push(variableFromValue(label, value, collectionKey, modeNames, tree, warnings))
    } else if (isPlainObject(value)) {
      const modeKeys = modeMapKeys(value, modeNames)
      if (modeKeys !== null) {
        out.push(variableFromModeMap(label, value, modeKeys, modeNames, collectionKey, tree, warnings))
      } else if (Object.keys(value).length === 0) {
        warnings.push(`${collectionKey}/${label}: empty group, skipped`)
      } else {
        walk(value, [...prefix, key], collectionKey, modeNames, tree, warnings, out)
      }
    } else {
      warnings.push(`${collectionKey}/${label}: unsupported value type, skipped`)
    }
  }
}

/**
 * A leaf object is a per-mode value map — not a group of sibling variables —
 * when it has two or more token-value entries whose keys all belong to the
 * collection's mode set. Without the collection's `modes` metadata this
 * returns null, so such objects are treated as nested groups instead.
 */
function modeMapKeys(value: Node, modeNames: string[]): string[] | null {
  const keys = Object.keys(value)
  if (keys.length < 2) return null
  if (!Object.values(value).every(isTokenLeaf)) return null
  const lower = modeNames.map(m => m.toLowerCase())
  if (!keys.every(k => lower.includes(k.toLowerCase()))) return null
  return keys.map(k => modeNames[lower.indexOf(k.toLowerCase())])
}

function variableFromValue(
  name: string,
  value: TokenValue,
  collectionKey: string,
  modeNames: string[],
  tree: TokenTree,
  warnings: string[]
): ImportVariable {
  const type = inferType(value, tree, collectionKey, name, [], warnings)
  validateAlphaRef(value, collectionKey, name, tree, warnings)
  const values: Record<string, TokenValue> = {}
  for (const mode of modeNames) values[mode] = value
  return { name, type, values }
}

/** an alpha that is itself a reference must point at an existing token —
 * otherwise it is dropped on import */
function validateAlphaRef(value: TokenValue, collectionKey: string, label: string, tree: TokenTree, warnings: string[]): void {
  if (!isRefValue(value) || typeof value.alpha !== 'object' || value.alpha === null) return
  if (resolveNode(tree, value.alpha.$path) === undefined) {
    warnings.push(`${collectionKey}/${label}: alpha reference "${value.alpha.$path}" is not a token — the alpha is dropped on import`)
  }
}

function variableFromModeMap(
  name: string,
  map: Node,
  keys: string[],
  modeNames: string[],
  collectionKey: string,
  tree: TokenTree,
  warnings: string[]
): ImportVariable {
  const values: Record<string, TokenValue> = {}
  for (const key of keys) {
    const value = map[key.toLowerCase()] ?? map[key]
    values[key] = value as TokenValue
  }
  const first = values[keys[0]]
  for (const mode of modeNames) {
    if (!(mode in values)) values[mode] = first
  }
  for (const key of keys) validateAlphaRef(values[key], collectionKey, name, tree, warnings)
  const types = modeNames.map(mode => inferType(values[mode], tree, collectionKey, name, [], warnings))
  const type = types[0]
  if (types.some(t => t !== type)) {
    warnings.push(`${name}: per-mode values infer different types — using "${type}"`)
  }
  return { name, type, values }
}

function resolveNode(tree: TokenTree, path: string): unknown {
  let current: unknown = tree
  for (const segment of path.split('/')) {
    if (!isPlainObject(current)) return undefined
    current = (current as Node)[segment]
    if (current === undefined) return undefined
  }
  return current
}

function inferType(value: TokenValue, tree: TokenTree, collectionKey: string, label: string, seen: string[], warnings: string[]): FigmaVarType {
  if (typeof value === 'number') return 'FLOAT'
  if (typeof value === 'boolean') return 'BOOLEAN'
  if (typeof value === 'string') return HEX_RE.test(value) ? 'COLOR' : 'STRING'
  const ref = value as TokenRef
  if (seen.includes(ref.$path)) {
    warnings.push(`${collectionKey}/${label}: cyclic reference at "${ref.$path}" — type defaults to STRING`)
    return 'STRING'
  }
  const target = resolveNode(tree, ref.$path)
  const label2 = `${label}→${ref.$path}`
  if (isTokenLeaf(target)) return inferType(target as TokenValue, tree, collectionKey, label2, [...seen, ref.$path], warnings)
  if (isPlainObject(target)) {
    const values = Object.values(target)
    if (values.length > 0 && values.every(isTokenLeaf)) {
      return inferType(values[0] as TokenValue, tree, collectionKey, label2, [...seen, ref.$path], warnings)
    }
  }
  warnings.push(`${collectionKey}/${label}: reference target "${ref.$path}" is not a token — type defaults to STRING`)
  return 'STRING'
}

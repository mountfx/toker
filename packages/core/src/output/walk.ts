import {
  EXT_KEY, isColorAliasValue, isPointerRefValue, isTreeToken, colorRefSegments, tokenRefSegments,
  extOf, type Tree, type TreeAxis, type TreeToken, type TreeValue
} from '../tree'

/**
 * Flattens a DTCG tree into renderable entries. The tree's own metadata
 * carries the semantics the old notation had to guess: mode-map groups are
 * marked, axis contexts are declared per collection, and provenance
 * (formulas, color ops, alpha/offset overrides) rides on the tokens.
 */

export interface Provenance {
  formula?: string
  colorOp?: Record<string, unknown>
  /** alpha override on an alias — normalized from the composed value shape */
  alpha?: number | string
  offset?: string | number
}

export interface WalkEntry {
  /** full path from the collection down to the token, e.g. ['Color', 'Primary', '500'] */
  path: string[]
  /** the collection's figma mode names, verbatim */
  modes: string[]
  /** the collection's axis contexts, when declared */
  axes?: Record<string, TreeAxis>
  type: string
  /** a single collapsed value, or a per-mode map keyed by figma mode names */
  value: TreeValue | Record<string, TreeValue>
  /** true when the value is a per-mode map (the tree marked the group) */
  modeMap: boolean
  /** provenance for single values */
  provenance?: Provenance
  /** provenance per mode, for mode-map tokens */
  modeProvenance?: Record<string, Provenance>
}

export interface WalkResult {
  entries: WalkEntry[]
  warnings: string[]
}

export function walkTree(tree: Tree): WalkResult {
  const entries: WalkEntry[] = []
  const warnings: string[] = []

  for (const [collectionKey, collection] of Object.entries(tree)) {
    if (collectionKey.startsWith('$')) continue
    const ext = extOf(collection)
    const modes = ext?.modes !== undefined && Array.isArray(ext.modes) && ext.modes.length > 0 ? ext.modes : ['Default']
    const axes = ext?.axes
    walkGroup(collection, [collectionKey], modes, axes, entries, warnings)
  }

  return { entries, warnings }
}

function provenanceOf(token: TreeToken): Provenance | undefined {
  const ext = extOf(token)
  if (ext === undefined) return undefined
  const prov: Provenance = {}
  if (ext.formula !== undefined) prov.formula = ext.formula
  if (ext.colorOp !== undefined) prov.colorOp = ext.colorOp
  if (ext.offset !== undefined) prov.offset = ext.offset
  return Object.keys(prov).length > 0 ? prov : undefined
}

/**
 * Normalizes a token's value into the internal entry representation:
 * composed colors (colorSpace + components pointer + alpha) become an alias
 * string plus provenance.alpha, and token-level JSON Pointer references
 * (read-side, DTCG §7.1.2) become `{dot.path}` alias strings. Resolution and
 * warnings stay downstream — this is pure shape conversion.
 */
function normalizeValue(
  token: TreeToken,
  warnings: string[],
  label: string
): { value: TreeValue; alpha?: number | string } | undefined {
  const value = token.$value
  if (isColorAliasValue(value)) {
    const segments = colorRefSegments(value.components.$ref)
    if (segments === undefined) {
      warnings.push(`${label}: invalid components pointer "${value.components.$ref}" — skipped`)
      return undefined
    }
    const alias = `{${segments.join('.')}}`
    let alpha: number | string | undefined
    if (typeof value.alpha === 'number') {
      alpha = value.alpha
    } else if (value.alpha !== undefined) {
      const alphaSegments = tokenRefSegments(value.alpha.$ref)
      if (alphaSegments === undefined) {
        warnings.push(`${label}: invalid alpha pointer "${value.alpha.$ref}" — emitted without alpha`)
      } else {
        alpha = `{${alphaSegments.join('.')}}`
      }
    }
    return { value: alias, alpha }
  }
  if (isPointerRefValue(value)) {
    const segments = tokenRefSegments(value.$ref)
    if (segments === undefined) {
      warnings.push(`${label}: invalid pointer "${value.$ref}" — skipped`)
      return undefined
    }
    return { value: `{${segments.join('.')}}` }
  }
  return { value }
}

function walkGroup(
  group: Record<string, unknown>,
  prefix: string[],
  modes: string[],
  axes: Record<string, TreeAxis> | undefined,
  entries: WalkEntry[],
  warnings: string[]
): void {
  for (const [key, child] of Object.entries(group)) {
    if (key.startsWith('$')) continue
    const path = [...prefix, key]
    const label = path.join('.')
    if (isTreeToken(child)) {
      const normalized = normalizeValue(child, warnings, label)
      if (normalized === undefined) continue
      const provenance = provenanceOf(child)
      const entry: WalkEntry = {
        path,
        modes,
        axes,
        type: child.$type,
        value: normalized.value,
        modeMap: false
      }
      const merged: Provenance = { ...provenance, ...(normalized.alpha !== undefined ? { alpha: normalized.alpha } : {}) }
      if (Object.keys(merged).length > 0) entry.provenance = merged
      entries.push(entry)
      continue
    }
    const ext = extOf(child)
    if (ext?.modeMap === true) {
      // per-mode values: children keyed by figma mode names
      const value: Record<string, TreeValue> = {}
      const modeProvenance: Record<string, Provenance> = {}
      for (const [mode, modeChild] of Object.entries(child as Record<string, unknown>)) {
        if (mode.startsWith('$')) continue
        if (!isTreeToken(modeChild)) {
          warnings.push(`${label}: mode-map child "${mode}" is not a token — skipped`)
          continue
        }
        const normalized = normalizeValue(modeChild, warnings, `${label} (${mode})`)
        if (normalized === undefined) continue
        value[mode] = normalized.value
        const prov = provenanceOf(modeChild)
        const merged: Provenance = { ...prov, ...(normalized.alpha !== undefined ? { alpha: normalized.alpha } : {}) }
        if (Object.keys(merged).length > 0) modeProvenance[mode] = merged
      }
      if (Object.keys(value).length === 0) {
        warnings.push(`${label}: empty mode map — skipped`)
        continue
      }
      entries.push({ path, modes, axes, type: modeType(child as Record<string, unknown>, warnings, label), value, modeMap: true, modeProvenance: Object.keys(modeProvenance).length > 0 ? modeProvenance : undefined })
      continue
    }
    if (typeof child === 'object' && child !== null) {
      if (Object.keys(child).filter(k => !k.startsWith('$')).length === 0) {
        warnings.push(`${label}: empty group — skipped`)
        continue
      }
      walkGroup(child as Record<string, unknown>, path, modes, axes, entries, warnings)
    } else {
      warnings.push(`${label}: unsupported value — skipped`)
    }
  }
}

function modeType(group: Record<string, unknown>, warnings: string[], label: string): string {
  for (const child of Object.values(group)) {
    if (isTreeToken(child)) return child.$type
  }
  warnings.push(`${label}: mode map has no token children`)
  return 'string'
}

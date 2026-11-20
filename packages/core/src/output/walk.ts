import { EXT_KEY, isTreeToken, extOf, type Tree, type TreeAxis, type TreeToken, type TreeValue } from '../tree'

/**
 * Flattens a DTCG tree into renderable entries. The tree's own metadata
 * carries the semantics the old notation had to guess: mode-map groups are
 * marked, axis contexts are declared per collection, and provenance
 * (formulas, color ops, alpha/offset overrides) rides on the tokens.
 */

export interface Provenance {
  formula?: string
  colorOp?: Record<string, unknown>
  alpha?: number | string
  offset?: string | number
}

export interface WalkEntry {
  /** full path from the collection down to the token, e.g. ['Color', 'Primary', '500'] */
  path: string[]
  /** the collection's figma mode names, verbatim */
  modes: string[]
  /** the collection's axis contexts, when declared */
  dimensions?: Record<string, TreeAxis>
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
    const ext = extOf(collection)
    const modes = ext?.modes !== undefined && Array.isArray(ext.modes) && ext.modes.length > 0 ? ext.modes : ['Default']
    const dimensions = ext?.dimensions
    walkGroup(collection, [collectionKey], modes, dimensions, entries, warnings)
  }

  return { entries, warnings }
}

type ProvenanceCarrier = TreeToken & { $extensions?: { [EXT_KEY]?: Record<string, unknown> } }

function provenanceOf(token: TreeToken): Provenance | undefined {
  const ext = extOf(token)
  if (ext === undefined) return undefined
  const prov: Provenance = {}
  if (ext.formula !== undefined) prov.formula = ext.formula
  if (ext.colorOp !== undefined) prov.colorOp = ext.colorOp
  if (ext.alpha !== undefined) prov.alpha = ext.alpha
  if (ext.offset !== undefined) prov.offset = ext.offset
  return Object.keys(prov).length > 0 ? prov : undefined
}

function walkGroup(
  group: Record<string, unknown>,
  prefix: string[],
  modes: string[],
  dimensions: Record<string, TreeAxis> | undefined,
  entries: WalkEntry[],
  warnings: string[]
): void {
  for (const [key, child] of Object.entries(group)) {
    if (key.startsWith('$')) continue
    const path = [...prefix, key]
    const label = path.join('.')
    if (isTreeToken(child)) {
      entries.push({
        path,
        modes,
        dimensions,
        type: child.$type,
        value: child.$value,
        modeMap: false,
        provenance: provenanceOf(child as ProvenanceCarrier)
      })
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
        value[mode] = modeChild.$value
        const prov = provenanceOf(modeChild as ProvenanceCarrier)
        if (prov !== undefined) modeProvenance[mode] = prov
      }
      if (Object.keys(value).length === 0) {
        warnings.push(`${label}: empty mode map — skipped`)
        continue
      }
      entries.push({ path, modes, dimensions, type: modeType(child as Record<string, unknown>, warnings, label), value, modeMap: true, modeProvenance: Object.keys(modeProvenance).length > 0 ? modeProvenance : undefined })
      continue
    }
    if (typeof child === 'object' && child !== null) {
      if (Object.keys(child).filter(k => !k.startsWith('$')).length === 0) {
        warnings.push(`${label}: empty group — skipped`)
        continue
      }
      walkGroup(child as Record<string, unknown>, path, modes, dimensions, entries, warnings)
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

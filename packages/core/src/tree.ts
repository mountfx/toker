/**
 * The tree (`tokens.json`) — the interchange artifact. DTCG-exact: tokens,
 * groups, typed values and `{dot.path}` aliases, with the construct's
 * provenance carried in the sanctioned `$extensions` payload.
 */

export const EXT_KEY = 'dev.token-schema'

export interface TreeColor {
  colorSpace: 'srgb'
  components: [number, number, number]
  alpha?: number
  hex?: string
}

export interface TreeDimension {
  value: number
  unit: 'px' | 'rem'
}

/** DTCG literals plus the profile's string/boolean types (Figma requires them) */
export type TreeLiteral = TreeColor | TreeDimension | number | boolean | string | string[]

export type TreeValue = TreeLiteral | string /* `{dot.path}` alias or math expression */

/** axis context of a collection: how the axis is encoded and its values */
export interface TreeAxis {
  resolve: 'mode' | 'name'
  values: string[]
}

export interface TreeExtensions {
  /** the collection's figma mode names, verbatim; absent → single mode "Default" */
  modes?: string[]
  /** axis contexts of the collection's tokens */
  dimensions?: Record<string, TreeAxis>
  /** the group's children are per-figma-mode values (keys = mode names) */
  modeMap?: true
  /** the math expression the value was evaluated from */
  formula?: string
  /** the color op the value was evaluated from */
  colorOp?: Record<string, unknown>
  /** alpha override on an alias: 0–1 fraction or `{alias}` to a numeric token */
  alpha?: number | string
  /** length offset on an alias */
  offset?: string | number
}

export interface TreeExtensionsBox {
  $extensions?: { [EXT_KEY]?: TreeExtensions }
}

export interface TreeToken extends TreeExtensionsBox {
  $type: string
  $value: TreeValue
  $description?: string
}

/** a mode-map group: children keyed by figma mode names */
export interface TreeModeMap extends TreeExtensionsBox {
  $extensions: { [EXT_KEY]: TreeExtensions & { modeMap: true } }
  [mode: string]: unknown
}

export interface TreeGroup extends TreeExtensionsBox {
  $description?: string
  [name: string]: unknown
}

export type Tree = Record<string, TreeGroup>

export function extOf(node: unknown): TreeExtensions | undefined {
  const box = (node as TreeExtensionsBox).$extensions
  return box?.[EXT_KEY]
}

export function isTreeToken(node: unknown): node is TreeToken {
  return typeof node === 'object' && node !== null && '$value' in node
}

export function isModeMap(node: unknown): node is TreeModeMap {
  return typeof node === 'object' && node !== null && !isTreeToken(node) && extOf(node)?.modeMap === true
}

/** walks a dot/segment path into the tree; undefined when it does not resolve */
export function resolveNode(tree: Tree, segments: string[]): unknown {
  let current: unknown = tree
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
    if (current === undefined) return undefined
  }
  return current
}

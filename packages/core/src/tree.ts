/**
 * The tree (`tokens.json`) — the interchange artifact. DTCG-exact: tokens,
 * groups, typed values and `{dot.path}` aliases, with the construct's
 * provenance carried in the sanctioned `$extensions` payload.
 */
import { Color, DimensionValue } from './color'

export const EXT_KEY = 'dev.token-schema'

/** DTCG literals plus the profile's string/boolean types (Figma requires them) */
export type TreeLiteral = Color | DimensionValue | number | boolean | string | string[]

/** a color aliased by JSON Pointer (DTCG §7.3 property-level reference) with an alpha override */
export interface ColorAliasValue {
  colorSpace: 'srgb'
  components: { $ref: string }
  alpha?: number | { $ref: string }
}

/** a token-level JSON Pointer reference (DTCG §7.1.2 — read-side; we write curly-form aliases) */
export interface PointerRefValue {
  $ref: string
}

export type TreeValue = TreeLiteral | ColorAliasValue | PointerRefValue | string /* `{dot.path}` alias or math expression */

/** RFC 6901 pointer → document segments: '#/a/b' → ['a', 'b'], with ~0/~1 unescaped */
export function pointerToSegments(pointer: string): string[] | undefined {
  if (!pointer.startsWith('#/')) return undefined
  return pointer
    .slice(2)
    .split('/')
    .map(segment => segment.replace(/~1/g, '/').replace(/~0/g, '~'))
}

/** document segments → RFC 6901 pointer, with ~ and / escaped */
export function segmentsToPointer(segments: string[]): string {
  return '#' + segments.map(segment => '/' + segment.replace(/~/g, '~0').replace(/\//g, '~1')).join('')
}

/** '#/a/b/$value/components' → ['a', 'b'] — the color a composed value aliases */
export function colorRefSegments(pointer: string): string[] | undefined {
  const segments = pointerToSegments(pointer)
  if (segments === undefined || segments.length < 3) return undefined
  if (segments[segments.length - 1] !== 'components' || segments[segments.length - 2] !== '$value') return undefined
  return segments.slice(0, -2)
}

/** '#/a/b' or '#/a/b/$value' → ['a', 'b'] — the token a reference addresses */
export function tokenRefSegments(pointer: string): string[] | undefined {
  const segments = pointerToSegments(pointer)
  if (segments === undefined || segments.length < 1) return undefined
  if (segments[segments.length - 1] === '$value') return segments.slice(0, -1)
  return segments
}

export function isColorAliasValue(v: unknown): v is ColorAliasValue {
  return (
    typeof v === 'object' && v !== null && 'colorSpace' in v &&
    typeof (v as ColorAliasValue).components === 'object' && (v as ColorAliasValue).components !== null &&
    '$ref' in ((v as ColorAliasValue).components as object)
  )
}

export function isPointerRefValue(v: unknown): v is PointerRefValue {
  return typeof v === 'object' && v !== null && '$ref' in v
}

/** a `{dot.path}` alias string — tree-value syntax, one home */
export function isAliasString(v: unknown): boolean {
  return typeof v === 'string' && /^\{[^{}]+\}$/.test(v.trim())
}

/** axis context of a collection: how the axis is encoded and its values */
export interface TreeAxis {
  encoding: 'mode' | 'name'
  values: string[]
}

export interface TreeExtensions {
  /** the collection's figma mode names, verbatim; absent → single mode "Default" */
  modes?: string[]
  /** axis contexts of the collection's tokens */
  axes?: Record<string, TreeAxis>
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

export interface WithExtensions {
  $extensions?: { [EXT_KEY]?: TreeExtensions }
}

export interface TreeToken extends WithExtensions {
  $type: string
  $value: TreeValue
  $description?: string
}

export interface TreeGroup extends WithExtensions {
  $description?: string
  [name: string]: unknown
}

export type Tree = Record<string, TreeGroup>

export function extOf(node: unknown): TreeExtensions | undefined {
  const box = (node as WithExtensions).$extensions
  return box?.[EXT_KEY]
}

export function isTreeToken(node: unknown): node is TreeToken {
  return typeof node === 'object' && node !== null && '$value' in node
}

export function isModeMap(node: unknown): boolean {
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

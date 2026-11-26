/**
 * The token domain — the value shapes and helpers every layer shares.
 * Values are DTCG-exact (literals, composed colors, pointer references)
 * plus the profile's string/boolean types and `{dot.path}` alias strings;
 * the sanctioned `$extensions` payload carries provenance across the
 * figma boundary.
 */
import { Color, DimensionValue } from './color.ts'

/** the vendor extension key the toker profile rides: `$extensions["dev.toker"]`
 *  (format §5.2.3) — roles, palette generation, family templates and the
 *  declared scales (§1.1). Changing it is a wire-format change. */
export const EXT_KEY = 'dev.toker'

/** DTCG literals plus the profile's string/boolean types (Figma requires them) */
export type TokenLiteral = Color | DimensionValue | number | boolean | string | string[]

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

/** everything a token's `$value` may carry: the literals ({@linkcode
 *  TokenLiteral}), the §7.3 composed forms ({@linkcode ColorAliasValue},
 *  {@linkcode PointerRefValue}), and a `{dot.path}` alias string — resolved
 *  per input by {@linkcode resolve} (§3.3) */
export type TokenValue = TokenLiteral | ColorAliasValue | PointerRefValue | string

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

/** type guard: DTCG §7.3 composed color — aliased components with an
 *  optional numeric or aliased alpha. Kept as a *reference* by the render
 *  targets when the referenced color is reachable (§4). */
export function isColorAliasValue(v: unknown): v is ColorAliasValue {
  return (
    typeof v === 'object' && v !== null && 'colorSpace' in v &&
    typeof (v as ColorAliasValue).components === 'object' && (v as ColorAliasValue).components !== null &&
    '$ref' in ((v as ColorAliasValue).components as object)
  )
}

/** type guard: a property-level reference `{ $ref: '#/…' }` (format §7.3) —
 *  how composed colors point at another token's components or alpha */
export function isPointerRefValue(v: unknown): v is PointerRefValue {
  return typeof v === 'object' && v !== null && '$ref' in v
}

/** the declared scale roles (profile `scales`, §1.1) — the closed vocabulary,
 *  one home; both the construct's validation and the targets read it */
export const SCALE_ROLES = ['spacing', 'radius', 'type', 'font', 'font-weight'] as const

/** the alias-value syntax has one home: parses a `{dot.path}` string to its path */
export function parseAlias(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const trimmed = v.trim()
  return /^\{[^{}]+\}$/.test(trimmed) ? trimmed.slice(1, -1) : undefined
}

/** a `{dot.path}` alias string — alias-value syntax, one home */
export function isAliasString(v: unknown): boolean {
  return parseAlias(v) !== undefined
}

/** the toker extension payload riding a node's `$extensions[EXT_KEY]` */
export interface TokenExtensions {
  /** alpha override on an alias: 0–1 fraction or `{alias}` to a numeric token */
  alpha?: number | string
}

export interface WithExtensions {
  $extensions?: { [EXT_KEY]?: TokenExtensions }
}

/** a DTCG token object — the leaf shape every layer walks */
export interface TokenNode extends WithExtensions {
  $type: string
  $value: TokenValue
  $description?: string
}

/** reads a node's toker extensions (`$extensions[EXT_KEY]`), if any */
export function extOf(node: unknown): TokenExtensions | undefined {
  const box = (node as WithExtensions).$extensions
  return box?.[EXT_KEY]
}

/** type guard: an object carrying `$value` is a token; without one, a group
 *  (§1.3) — the leaf-vs-branch distinction every layer walks on */
export function isTokenNode(node: unknown): node is TokenNode {
  return typeof node === 'object' && node !== null && '$value' in node
}

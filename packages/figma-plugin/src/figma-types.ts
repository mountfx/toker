/**
 * Types describing figma's own variable structure, as extracted by the
 * plugin's `valuesByMode` reads. The plugin owns this knowledge; core only
 * receives the token tree produced from it.
 */

export interface FigmaAliasValue {
  $alias: string
}

/**
 * figma's VariableComposedColor, after extraction: the color part is either a
 * hex string (literal, possibly with an 8-digit alpha) or an alias; the
 * opacity part is a percentage (6 means 6%) or an alias to a numeric variable.
 * At least one of the two must be an alias.
 */
export interface FigmaComposedColor {
  color: string | FigmaColorLiteral | FigmaAliasValue
  opacity: number | FigmaAliasValue
}

import type { Color } from '@token-schema/core'

/** a literal color, extracted natively as 0–1 components (no hex round-trip) */
export type FigmaColorLiteral = Color

export type FigmaValue = string | number | boolean | FigmaAliasValue | FigmaColorLiteral | FigmaComposedColor

export type FigmaVarType = 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN'

export interface FigmaVariable {
  description?: string
  name: string
  type: FigmaVarType
  values: Record<string, FigmaValue>
}

export interface FigmaCollection {
  description?: string
  name: string
  modes: string[]
  hiddenFromPublishing: boolean
  variables: FigmaVariable[]
}

export interface FigmaOutput {
  collections: FigmaCollection[]
}

/**
 * shared value-shape predicates — the extractor, the exporter and the
 * importer all reason about the same figma value shapes
 */

export function isAliasValue(v: unknown): v is FigmaAliasValue {
  return typeof v === 'object' && v !== null && '$alias' in v
}

export function isComposedValue(
  v: unknown
): v is { color: string | FigmaAliasValue; opacity: number | FigmaAliasValue } {
  return (
    typeof v === 'object' && v !== null &&
    'color' in v && 'opacity' in v && !('$path' in v) && !('$alias' in v)
  )
}

/** a token-tree reference, as produced by the exporter and consumed by the importer */
export function isPathValue(v: unknown): v is { $path: string; alpha?: number | { $path: string } } {
  return typeof v === 'object' && v !== null && '$path' in v
}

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
  color: string | FigmaAliasValue
  opacity: number | FigmaAliasValue
}

export type FigmaValue = string | number | boolean | FigmaAliasValue | FigmaComposedColor

export type FigmaVarType = 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN'

export interface FigmaVariable {
  name: string
  type: FigmaVarType
  values: Record<string, FigmaValue>
}

export interface FigmaCollection {
  name: string
  modes: string[]
  hiddenFromPublishing: boolean
  variables: FigmaVariable[]
}

export interface FigmaOutput {
  collections: FigmaCollection[]
}

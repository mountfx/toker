/**
 * The schema-definition format: the token tree with type descriptors instead
 * of values, plus the `schemes` generator. A definition describes the shape
 * of a final token tree — which schemes exist and how roles bind to them is
 * project data, not part of the definition. `construct` in this package
 * turns a definition plus project data into a token tree.
 *
 * This module is types only by design.
 */

/**
 * a reference to another token in the produced tree. paths may contain
 * `{role}` templates (e.g. "Color/{primary}/600") — project data binds each
 * referenced role to one of the actual scheme groups.
 */
export interface SchemaValueRef {
  $ref: string
}

/** per-mode values, keyed by the collection's mode names */
export interface SchemaValueMap {
  [mode: string]: SchemaValue
}

/**
 * a leaf descriptor is either a type keyword (the value comes from project
 * data) or a fixed literal value — any string that is not a type keyword,
 * any number, any boolean.
 */
export type SchemaValue = string | number | boolean | SchemaValueRef | SchemaValueMap

/** the shape every generated scheme group carries */
export interface SchemaSchemes {
  steps: Array<string | number>
  /**
   * extra step keys generated from alpha variants of the same scale
   * (e.g. radix's a1..a12) — the data supplies one value per step plus one
   * per alpha step, positionally
   */
  alphaSteps?: Array<string | number>
  /**
   * per-variant palettes (e.g. radix's light/dark scales) — the data
   * supplies {variant: colors} and the construct generates one group per
   * variant, named {scheme}-{variant}
   */
  variants?: string[]
}

export interface SchemaCollection {
  /**
   * the collection's figma modes. when omitted, the modes are inferred:
   * a collection containing `*`-keyed mode maps gets one mode per data
   * scheme, everything else defaults to ["Default"].
   */
  modes?: string[]
  /** generates one scheme group per project scheme, shaped by `steps` */
  schemes?: SchemaSchemes
  [name: string]: SchemaValue | SchemaSchemes | string[] | undefined
}

export interface SchemaDefinition {
  name: string
  description?: string
  /**
   * the contract's role names — used for the plugin's role fields and for
   * unbound-role validation. roles are contract; scheme names are data.
   */
  roles?: string[]
  collections: Record<string, SchemaCollection>
}

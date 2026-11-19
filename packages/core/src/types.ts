/**
 * The token-tree notation: a tree of groups whose leaves are literals or
 * references. This is the shared contract between the figma plugin (which
 * produces it) and future tooling that consumes or emits it.
 */

/** A reference to another token in the tree, addressed by its dotted path. */
export interface TokenRef {
  $path: string
  /** alpha override in the 0..1 fraction range, applied on top of the target color */
  alpha?: number
  /** length offset in px or rem (e.g. "-4px", "0.5rem"), applied on top of the target length */
  offset?: string | number
}

export type TokenValue = string | number | boolean | TokenRef

export interface TokenGroup {
  description?: string
  [name: string]: TokenValue | TokenGroup | undefined
}

export type TokenTree = Record<string, TokenGroup>

/**
 * The token-tree notation: a tree of groups whose leaves are literals or
 * references. This is the shared contract between the figma plugin (which
 * produces it) and future tooling that consumes or emits it.
 */

/** A reference to another token in the tree, addressed by its dotted path. */
export interface TokenRef {
  $path: string
  /**
   * alpha override applied on top of the target color: either a 0..1
   * fraction, or a reference to a numeric token whose value is passed
   * through unchanged (figma interprets it as a percentage)
   */
  alpha?: number | TokenRef
  /** length offset in px or rem (e.g. "-4px", "0.5rem"), applied on top of the target length */
  offset?: string | number
}

export type TokenValue = string | number | boolean | TokenRef

export interface TokenGroup {
  description?: string
  [name: string]: TokenValue | TokenGroup | undefined
}

/**
 * A top-level collection group. `modes` carries the mode names so imports can
 * tell per-mode values (mode maps keyed by lowercased mode names at leaf
 * positions) apart from nested token groups; single-mode collections carry
 * their one mode name as well.
 */
export interface TokenCollection {
  description?: string
  modes?: string[]
  [name: string]: TokenValue | TokenGroup | string[] | undefined
}

export type TokenTree = Record<string, TokenCollection>

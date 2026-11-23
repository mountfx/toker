import type { Tree } from '../tree'

/** one generated artifact: a filename and its full text content */
export interface RenderedFile {
  name: string
  content: string
}

/** the outcome of translating a token tree into a target's code */
export interface RenderResult {
  files: RenderedFile[]
  warnings: string[]
}

/**
 * An output target translates a token tree into platform code. The registry
 * lives in core so every consumer (the figma plugin today, CLIs later) shares
 * one translation per language.
 */
export interface OutputTarget {
  /** registry key, e.g. 'tailwind' — what consumers select by */
  name: string
  /** human display name, e.g. 'Tailwind CSS' */
  label: string
  /** the conventional filename for this target's output */
  filename: string
  render(tree: Tree): RenderResult
}

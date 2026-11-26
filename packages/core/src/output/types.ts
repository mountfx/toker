import type { ResolverDocument } from '../resolver-doc.ts'

/** one generated artifact: a filename and its full text content */
export interface RenderedFile {
  name: string
  content: string
}

/** the outcome of translating a resolver document into a target's code */
export interface RenderResult {
  files: RenderedFile[]
  warnings: string[]
}

/**
 * An output target translates a resolver document into platform code. The
 * registry lives in core so every consumer (the figma plugin today, CLIs
 * later) shares one translation per language.
 */
export interface OutputTarget {
  /** registry key, e.g. 'tailwind' — what consumers select by */
  name: string
  /** human display name, e.g. 'Tailwind CSS' */
  label: string
  /** the conventional filename for this target's output */
  filename: string
  render(doc: ResolverDocument): RenderResult
}

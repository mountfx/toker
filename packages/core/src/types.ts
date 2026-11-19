export type PlaceholderType = 'color' | 'number' | 'string'

export interface RefValue {
  $ref: string
}

export interface DerivedValue {
  $base: string
  $offset: string
}

export type SchemaValue = string | number | RefValue | DerivedValue

export interface SchemaToken {
  [variantOrKey: string]: SchemaValue | SchemaToken | PlaceholderType
}

export interface SchemaTree {
  [name: string]: SchemaToken
}

export type TokenKind = 'COLOR' | 'FLOAT' | 'STRING'

export interface ResolvedValue {
  kind: TokenKind
  value: string | number
  oklch?: string
  raw?: string
  chain: string[]
  perScheme?: Record<string, ResolvedValue>
  calc?: { base: string; offset: string }
  alpha?: number
  refTarget?: string
}

export interface ResolvedToken {
  description?: string
  variants?: Record<string, ResolvedValue>
  value?: ResolvedValue
}

export interface ResolvedTree {
  [name: string]: ResolvedTree | ResolvedToken
}

export interface ResolvedMeta {
  variants: string[]
  schemes: string[]
  defaultScheme: string
  contractNode: string
}

export interface ResolvedOutput {
  meta: ResolvedMeta
  tree: ResolvedTree
}

export interface FigmaComposedColor {
  color: FigmaValue
  opacity: FigmaValue
}

export type FigmaValue =
  | string
  | number
  | { $path: string; alpha?: number }
  | FigmaComposedColor
export type FigmaVarType = 'COLOR' | 'FLOAT' | 'STRING'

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

export interface GenerateOptions {
  data?: unknown
}

export interface GenerateResult {
  resolved: ResolvedOutput
  css: string
  figma: FigmaOutput
  tokens: TokensOutput
  agentsMd: string
}

export interface TokensOutput {
  meta: ResolvedMeta
  tokens: Record<string, {
    description?: string
    values: Record<string, ResolvedValue>
    chains: Record<string, string[]>
  }>
  groups: Record<string, Record<string, ResolvedValue>>
}

export class ValidationError extends Error {
  readonly issues: readonly string[]

  constructor(issues: readonly string[]) {
    super(`token schema validation failed:\n${issues.map(i => `  - ${i}`).join('\n')}`)
    this.name = 'ValidationError'
    this.issues = issues
  }
}

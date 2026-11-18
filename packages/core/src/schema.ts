import { z } from 'zod'
import { SchemaTree, ValidationError } from './types'

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/
const SEGMENT_RE = /^[a-zA-Z0-9_-]+$|\*$/
const OFFSET_RE = /^-?[0-9]+(\.[0-9]+)?(px|rem)$/

const refValue = z
  .object({
    $ref: z
      .string()
      .refine(
        p => p.split('.').every(s => SEGMENT_RE.test(s)),
        'reference paths must be dot-separated names with at most one "*" segment'
      )
      .refine(p => p.split('.').filter(s => s === '*').length <= 1, 'at most one wildcard segment is allowed')
      .refine(p => !p.startsWith('*'), 'wildcard cannot be the first segment')
  })
  .strict()

const derivedValue = z
  .object({
    $base: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*(\.[a-zA-Z0-9_-]+)*$/, 'invalid base path'),
    $offset: z.string().regex(OFFSET_RE, 'offset must be a px or rem length')
  })
  .strict()

const zValue: z.ZodType<any> = z.lazy(() =>
  z.union([z.string(), z.number(), refValue, derivedValue, zNode])
)

const zNode: z.ZodType<any> = z.record(
  z.string().regex(NAME_RE, 'token names must be alphanumeric with dashes (no ".", "/", "$")'),
  zValue
)

export const tokenTreeZod = z.record(z.string().regex(NAME_RE), zValue)

export function parseTokenTree(input: unknown): SchemaTree {
  const result = tokenTreeZod.safeParse(input)
  if (result.success) return result.data as SchemaTree
  const issues = result.error.issues.map(i => {
    const path = i.path.length > 0 ? i.path.join('.') : '(root)'
    return `${path}: ${i.message}`
  })
  throw new ValidationError(issues)
}

export function parseTokenTreeIssues(input: unknown): string[] {
  const result = tokenTreeZod.safeParse(input)
  if (result.success) return []
  return result.error.issues.map(i => {
    const path = i.path.length > 0 ? i.path.join('.') : '(root)'
    return `${path}: ${i.message}`
  })
}

const laxModeName = z.string().min(1)

const laxValue: z.ZodType<any> = z.union([
  z.string(),
  z.number(),
  z.object({ $alias: z.string().min(1) }).passthrough(),
  z.object({ $ref: z.string().min(1) }).passthrough()
])

export const figmaStateZod = z
  .object({
    collections: z.array(
      z
        .object({
          name: z.string().min(1),
          modes: z.array(laxModeName),
          hiddenFromPublishing: z.boolean(),
          variables: z.array(
            z
              .object({
                name: z.string().min(1),
                type: z.string(),
                values: z.record(z.string(), laxValue)
              })
              .passthrough()
          )
        })
        .passthrough()
    )
  })
  .passthrough()

export function parseFigmaStateIssues(input: unknown): string[] {
  const result = figmaStateZod.safeParse(input)
  if (result.success) return []
  return result.error.issues.map(i => {
    const path = i.path.length > 0 ? i.path.join('.') : '(root)'
    return `extracted state ${path}: ${i.message}`
  })
}

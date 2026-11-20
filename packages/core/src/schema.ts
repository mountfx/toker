/**
 * The schema — the authoring artifact. A "token-schema profile" of the W3C
 * DTCG format: static parts follow DTCG exactly; the profile's extension keys
 * (`$variants`, `$dimensions`, `$family`, root `version`/`name`/`roles`) and
 * the `string`/`boolean` value types are documented in docs/format.md.
 * Zod validates definitions at construct time.
 */
import { z } from 'zod'

export interface SchemaColor {
  colorSpace: 'srgb'
  components: [number, number, number]
  alpha?: number
  hex?: string
}

export interface SchemaDimension {
  value: number
  unit: 'px' | 'rem'
}

export type SchemaLiteral = SchemaColor | SchemaDimension | number | boolean | string | string[]

export type SchemaOpName = 'mix' | 'darken' | 'lighten' | 'alpha'

export interface SchemaOp {
  $op: SchemaOpName
  [arg: string]: unknown
}

/** a token: `$value` is a literal, an alias/expression string, or a color op; tokens varying per axis carry `$variants` instead of a static `$value` */
export interface SchemaValueNode {
  $type?: string
  $description?: string
  $value?: SchemaLiteral | string | SchemaOp
  /** per-value values for exactly one axis, keyed by axis name */
  $variants?: Record<string, Record<string, SchemaValueNode>>
}

export interface SchemaFamilyPalette {
  dimension: string
  steps: Array<string | number>
  alphaSteps?: Array<string | number>
  variants?: string[]
}

export interface SchemaFamilyTokens {
  dimension: string
  tokens: Record<string, SchemaValueNode>
}

export type SchemaFamily = SchemaFamilyPalette | SchemaFamilyTokens

export interface SchemaGroupNode {
  $description?: string
  /** default value type for children (DTCG group type inheritance) */
  $type?: string
  /** the group's variant scope: ordered axes; "data" takes values from project data */
  $dimensions?: Record<string, string[] | 'data'>
  /** data-driven placeholder: the group is replaced per axis value */
  $family?: SchemaFamily
  [child: string]: SchemaValueNode | SchemaGroupNode | unknown
}

export interface SchemaDefinition {
  version: 2
  name: string
  description?: string
  /** the global `{role}` vocabulary — project data binds each role to a scheme */
  roles?: string[]
  [collection: string]: SchemaGroupNode | string | number | string[] | undefined
}

// ---------------------------------------------------------------- zod schemas

const colorValue = z.object({
  colorSpace: z.literal('srgb'),
  components: z.tuple([z.number(), z.number(), z.number()]),
  alpha: z.number().min(0).max(1).optional(),
  hex: z.string().optional()
})

const dimensionValue = z.object({
  value: z.number(),
  unit: z.enum(['px', 'rem'])
})

const literalValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  colorValue,
  dimensionValue,
  z.array(z.string())
])

const opValue = z
  .object({ $op: z.enum(['mix', 'darken', 'lighten', 'alpha']) })
  .passthrough()

export const valueNodeSchema: z.ZodType<SchemaValueNode> = z.lazy(() =>
  z
    .object({
      $type: z.string().optional(),
      $description: z.string().optional(),
      $value: z.union([literalValue, opValue]).optional(),
      $variants: z.record(z.string(), z.record(z.string(), valueNodeSchema)).optional()
    })
    .strict()
    .refine(node => node.$value !== undefined || node.$variants !== undefined, {
      message: 'a token needs $value or $variants'
    })
)

const familySchema: z.ZodType<SchemaFamily> = z.union([
  z
    .object({
      dimension: z.string(),
      steps: z.array(z.union([z.string(), z.number()])),
      alphaSteps: z.array(z.union([z.string(), z.number()])).optional(),
      variants: z.array(z.string()).optional()
    })
    .strict(),
  z
    .object({
      dimension: z.string(),
      tokens: z.record(z.string(), valueNodeSchema)
    })
    .strict()
])

const childSchema: z.ZodType<SchemaValueNode | SchemaGroupNode> = z.lazy(() =>
  z.union([valueNodeSchema, groupSchema])
)

export const groupSchema: z.ZodType<SchemaGroupNode> = z.lazy(() =>
  z
    .object({
      $description: z.string().optional(),
      $type: z.string().optional(),
      $dimensions: z.record(z.string(), z.union([z.array(z.string()), z.literal('data')])).optional(),
      $family: familySchema.optional()
    })
    .catchall(childSchema)
)

export const definitionSchema: z.ZodType<SchemaDefinition> = z
  .object({
    version: z.literal(2),
    name: z.string(),
    description: z.string().optional(),
    roles: z.array(z.string()).optional()
  })
  .catchall(groupSchema)

/**
 * Validates and normalizes a definition. Hex-string color values become the
 * DTCG object form. Returns the parsed definition or the error text.
 */
export function parseDefinition(input: unknown): { ok: true; definition: SchemaDefinition } | { ok: false; issue: string } {
  const parsed = definitionSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const path = first?.path?.join('.') ?? ''
    return { ok: false, issue: `invalid schema definition${path ? ` at ${path}` : ''}: ${first?.message ?? 'unknown error'}` }
  }
  return { ok: true, definition: normalize(parsed.data as SchemaDefinition) }
}

/** hex-string color values on statically color-typed tokens become objects */
function normalize(definition: SchemaDefinition): SchemaDefinition {
  const out = JSON.parse(JSON.stringify(definition)) as SchemaDefinition
  walkGroup(out as unknown as SchemaGroupNode, undefined)
  return out

  function walkGroup(group: SchemaGroupNode, inheritedType: string | undefined): void {
    const groupType = (group.$type as string | undefined) ?? inheritedType
    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith('$')) continue
      if (isValueNode(child)) {
        walkValue(child, (child.$type as string | undefined) ?? groupType)
      } else if (typeof child === 'object' && child !== null) {
        walkGroup(child as SchemaGroupNode, groupType)
      }
    }
  }

  function walkValue(node: SchemaValueNode, inheritedType: string | undefined): void {
    const type = (node.$type as string | undefined) ?? inheritedType
    if (type === 'color' && typeof node.$value === 'string') {
      // a hex literal — alias strings never normalize (they start with "{")
      const parsed = parseHexLiteral(node.$value)
      if (parsed !== undefined) node.$value = parsed
    }
    for (const axisValues of Object.values(node.$variants ?? {})) {
      for (const variant of Object.values(axisValues)) walkValue(variant, type)
    }
  }

  function parseHexLiteral(s: string): SchemaColor | undefined {
    if (!s.startsWith('#')) return undefined
    let h = s.slice(1)
    if (h.length === 3) h = h.split('').map(c => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return undefined
    const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    const color: SchemaColor = {
      colorSpace: 'srgb',
      components: [byte(0), byte(2), byte(4)],
      hex: `#${h.slice(0, 6).toLowerCase()}`
    }
    if (h.length === 8) {
      const alpha = parseInt(h.slice(6, 8), 16) / 255
      if (alpha < 1) color.alpha = alpha
    }
    return color
  }
}

export function isValueNode(node: unknown): node is SchemaValueNode {
  return typeof node === 'object' && node !== null && ('$value' in node || '$variants' in node)
}

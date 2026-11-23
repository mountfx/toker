/**
 * The tree (`tokens.json`) — the interchange artifact. DTCG-exact: tokens,
 * groups, typed values and `{dot.path}` aliases, with the construct's
 * provenance carried in the sanctioned `$extensions` payload. This module
 * defines the zod schema describing that shape, from which the published
 * JSON Schema is derived (z.toJSONSchema) — single source of truth for
 * runtime validation and the emitted artifact.
 */
import { z } from 'zod'

const extensionsBox = z.object({
  $extensions: z.record(z.string(), z.unknown()).optional()
})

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

/** a color aliased by JSON Pointer (DTCG §7.3) with an optional alpha override */
const colorAliasValue = z.object({
  colorSpace: z.literal('srgb'),
  components: z.object({ $ref: z.string() }),
  alpha: z.union([z.number().min(0).max(1), z.object({ $ref: z.string() })]).optional()
})

/** a token-level JSON Pointer reference (DTCG §7.1.2 — read-side) */
const pointerRefValue = z.object({ $ref: z.string() })

const treeValue = z.union([
  colorValue,
  colorAliasValue,
  pointerRefValue,
  dimensionValue,
  z.number(),
  z.boolean(),
  z.string(),
  z.array(z.string())
])

const treeToken = z.object({
  $type: z.string(),
  $value: treeValue,
  $description: z.string().optional(),
  $extensions: z.record(z.string(), z.unknown()).optional()
})

/** groups and mode-map groups: arbitrary keys, optionally $description/$extensions */
const treeGroup: z.ZodType<Record<string, unknown>> = z.lazy(() =>
  z.object({
    $description: z.string().optional(),
    $extensions: z.record(z.string(), z.unknown()).optional()
  }).catchall(z.union([treeToken, treeGroup]))
)

export const treeSchema: z.ZodType<Tree> = z.record(z.string(), treeGroup)

export type Tree = Record<string, unknown>

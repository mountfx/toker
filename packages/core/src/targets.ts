/**
 * The schema-target registry — a target is a v2 definition plus its role
 * split (required = placeholders outside data contexts; optional = declared
 * but family-driven) and, when the definition's family declares palette
 * variants, their names (the plugin's scheme input shape).
 */
import { construct, roleSplit, type ConstructData, type ConstructResult } from './construct'
import type { SchemaDefinition, SchemaGroupNode } from './schema'
import shadcnDefinition from '../schema/shadcn.schema.json'
import shadcnSchemeDefinition from '../schema/shadcn-scheme.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'
import chakraDefinition from '../schema/chakra.schema.json'
import radixDefinition from '../schema/radix.schema.json'

export interface SchemaTarget {
  name: string
  required: string[]
  optional: string[]
  /** when the target's family supplies per-variant palettes ({light, dark}), their names */
  schemesVariants: string[] | null
  construct(data: ConstructData): ConstructResult
}

function familyVariants(group: SchemaGroupNode): string[] | null {
  for (const child of Object.values(group)) {
    if (typeof child !== 'object' || child === null) continue
    const family = (child as SchemaGroupNode).$family
    if (family !== undefined && 'variants' in family && family.variants !== undefined) {
      return [...family.variants]
    }
    const nested = familyVariants(child as SchemaGroupNode)
    if (nested !== null) return nested
  }
  return null
}

function target(name: string, definition: unknown): SchemaTarget {
  const def = definition as SchemaDefinition
  const split = roleSplit(def)
  let schemesVariants: string[] | null = null
  for (const collection of Object.values(def)) {
    if (typeof collection !== 'object' || collection === null) continue
    const variants = familyVariants(collection as SchemaGroupNode)
    if (variants !== null) {
      schemesVariants = variants
      break
    }
  }
  return {
    name,
    required: split.required,
    optional: split.optional,
    schemesVariants,
    construct(data: ConstructData): ConstructResult {
      return construct(def, data)
    }
  }
}

export const schemaTargets: SchemaTarget[] = [
  target('shadcn', shadcnDefinition),
  target('shadcn-scheme', shadcnSchemeDefinition),
  target('nuxt-ui', nuxtUiDefinition),
  target('chakra', chakraDefinition),
  target('radix', radixDefinition)
]

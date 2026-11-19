import type { SchemaDefinition } from './schema-definition'
import { construct, definitionRoleSplit, type ConstructData, type ConstructResult } from './construct'
import shadcnDefinition from '../schema/shadcn.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'
import chakraDefinition from '../schema/chakra.schema.json'
import radixDefinition from '../schema/radix.schema.json'
import shadcnSchemeDefinition from '../schema/shadcn-scheme.schema.json'

function schemesVariants(definition: unknown): string[] | null {
  const def = definition as SchemaDefinition
  for (const collection of Object.values(def.collections)) {
    if (collection.schemes?.variants) return [...collection.schemes.variants]
  }
  return null
}

export interface SchemaTarget {
  name: string
  required: string[]
  optional: string[]
  /** when the target's schemes supply per-variant palettes ({light, dark}), their names */
  schemesVariants: string[] | null
  construct(data: ConstructData): ConstructResult
}

function target(name: string, definition: unknown): SchemaTarget {
  const def = definition as SchemaDefinition
  return {
    name,
    ...definitionRoleSplit(def),
    schemesVariants: schemesVariants(def),
    construct(data) {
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

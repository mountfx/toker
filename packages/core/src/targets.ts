import type { SchemaDefinition } from './schema-definition'
import { construct, type ConstructData, type ConstructResult } from './construct'
import shadcnDefinition from '../schema/shadcn.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'
import chakraDefinition from '../schema/chakra.schema.json'
import radixThemesDefinition from '../schema/radix-themes.schema.json'

const ROLE_TEMPLATE = /\{([^}]+)\}/g

function collectRoles(value: unknown, roles: Set<string>): void {
  if (typeof value !== 'object' || value === null) return
  if ('$ref' in value) {
    for (const match of (value as { $ref: string }).$ref.matchAll(ROLE_TEMPLATE)) {
      if (match[1] !== '*') roles.add(match[1])
    }
    return
  }
  for (const inner of Object.values(value)) collectRoles(inner, roles)
}

/** the roles a definition's reference templates declare — the definition
 * never names the schemes themselves, project data binds each role. an
 * explicit `roles` list on the definition wins over the collected set. */
export function definitionRoles(definition: SchemaDefinition): string[] {
  if (definition.roles) return [...definition.roles]
  const roles = new Set<string>()
  for (const collection of Object.values(definition.collections)) {
    for (const [key, descriptor] of Object.entries(collection)) {
      if (key === 'modes' || key === 'schemes') continue
      collectRoles(descriptor, roles)
    }
  }
  return [...roles].sort()
}

export interface SchemaTarget {
  name: string
  roles: string[]
  construct(data: ConstructData): ConstructResult
}

function target(name: string, definition: unknown): SchemaTarget {
  const def = definition as SchemaDefinition
  return {
    name,
    roles: definitionRoles(def),
    construct(data) {
      return construct(def, data)
    }
  }
}

export const schemaTargets: SchemaTarget[] = [
  target('shadcn', shadcnDefinition),
  target('nuxt-ui', nuxtUiDefinition),
  target('chakra', chakraDefinition),
  target('radix-themes', radixThemesDefinition)
]

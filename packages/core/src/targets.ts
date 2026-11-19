import type { SchemaDefinition } from './schema-definition'
import { construct, type ConstructData, type ConstructResult } from './construct'
import shadcnDefinition from '../schema/shadcn.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'

const ROLE_TEMPLATE = /\{([^}]+)\}/g

function collectRoles(value: unknown, roles: Set<string>): void {
  if (typeof value !== 'object' || value === null) return
  if ('$ref' in value) {
    for (const match of (value as { $ref: string }).$ref.matchAll(ROLE_TEMPLATE)) {
      roles.add(match[1])
    }
    return
  }
  for (const inner of Object.values(value)) collectRoles(inner, roles)
}

/** the roles a definition's reference templates declare — the definition
 * never names the schemes themselves, project data binds each role */
export function definitionRoles(definition: SchemaDefinition): string[] {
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

export const schemaTargets: SchemaTarget[] = [
  {
    name: 'shadcn',
    roles: definitionRoles(shadcnDefinition as unknown as SchemaDefinition),
    construct(data) {
      return construct(shadcnDefinition as unknown as SchemaDefinition, data)
    }
  },
  {
    name: 'nuxt-ui',
    roles: definitionRoles(nuxtUiDefinition as unknown as SchemaDefinition),
    construct(data) {
      return construct(nuxtUiDefinition as unknown as SchemaDefinition, data)
    }
  }
]

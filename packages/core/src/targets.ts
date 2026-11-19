import type { SchemaDefinition } from './schema-definition'
import { construct, type ConstructData, type ConstructResult } from './construct'
import shadcnDefinition from '../schema/shadcn.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'
import chakraDefinition from '../schema/chakra.schema.json'
import radixThemesDefinition from '../schema/radix.schema.json'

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

/** the roles a definition needs: required = referenced by named {role}
 * templates (must be bound); optional = the definition's explicit `roles`
 * list beyond the required set (binding one generates its wildcard family).
 * the definition never names the schemes themselves, project data binds
 * each role */
export function definitionRoles(definition: SchemaDefinition): { required: string[]; optional: string[] } {
  const collected = new Set<string>()
  for (const collection of Object.values(definition.collections)) {
    for (const [key, descriptor] of Object.entries(collection)) {
      if (key === 'modes' || key === 'schemes') continue
      collectRoles(descriptor, collected)
    }
  }
  const required = [...collected].sort()
  const optional = (definition.roles ?? []).filter(role => !collected.has(role))
  return { required, optional: [...new Set(optional)].sort() }
}

export interface SchemaTarget {
  name: string
  required: string[]
  optional: string[]
  construct(data: ConstructData): ConstructResult
}

function target(name: string, definition: unknown): SchemaTarget {
  const def = definition as SchemaDefinition
  return {
    name,
    ...definitionRoles(def),
    construct(data) {
      return construct(def, data)
    }
  }
}

export const schemaTargets: SchemaTarget[] = [
  target('shadcn', shadcnDefinition),
  target('nuxt-ui', nuxtUiDefinition),
  target('chakra', chakraDefinition),
  target('radix', radixThemesDefinition)
]

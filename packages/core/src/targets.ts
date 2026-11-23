import { construct, type ConstructData, type ConstructResult } from './construct-v3'
import shadcnDefinition from '../schema/shadcn.schema.json'
import shadcnSchemeDefinition from '../schema/shadcn-scheme.schema.json'
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json'
import chakraDefinition from '../schema/chakra.schema.json'
import radixDefinition from '../schema/radix.schema.json'

export interface SchemaTarget {
  name: string
  label: string
  required: string[]
  optional: string[]
  /** when the target's palette declares per-variant palettes ({light, dark}), their names */
  paletteVariants: string[] | null
  construct(data: ConstructData): ConstructResult
}

interface FamilyTemplate {
  axis: string
  description?: string
  tokens: Record<string, Record<string, { $value: string }>>
}

/** reads the role list and family templates from the resolver document's $extensions */
function readProfile(doc: Record<string, unknown>): {
  roles: string[]
  families: FamilyTemplate[]
  paletteVariants: string[] | null
} {
  const ext = (doc.$extensions as Record<string, Record<string, unknown>> | undefined)?.['dev.token-schema'] as Record<string, unknown> | undefined
  const roles = (ext?.roles as string[] | undefined) ?? []
  const families = (ext?.families as FamilyTemplate[] | undefined) ?? []
  const palette = ext?.palette as { variants?: string[] } | undefined
  const paletteVariants = palette?.variants !== undefined && Array.isArray(palette.variants) ? [...palette.variants] : null
  return { roles, families, paletteVariants }
}

/** reads the declared modifier names from the resolver document */
function modifierNames(doc: Record<string, unknown>): string[] {
  return Object.keys((doc.modifiers as Record<string, unknown> | undefined) ?? {})
}

function target(name: string, label: string, definition: Record<string, unknown>): SchemaTarget {
  const profile = readProfile(definition)
  const mods = modifierNames(definition)
  // the first modifier is the "primary" switch; subsequent modifiers are secondary
  const required = mods.length > 0 ? profile.roles.filter(r => JSON.stringify(definition).includes(`{${r}}`)) : []
  const optional = profile.roles.filter(r => !required.includes(r))
  return {
    name,
    label,
    required,
    optional,
    paletteVariants: profile.paletteVariants,
    construct(data: ConstructData): ConstructResult {
      return construct(definition, data)
    }
  }
}

export const schemaTargets: SchemaTarget[] = [
  target('shadcn', 'shadcn', shadcnDefinition as Record<string, unknown>),
  target('shadcn-scheme', 'shadcn-scheme', shadcnSchemeDefinition as Record<string, unknown>),
  target('nuxt-ui', 'nuxt-ui', nuxtUiDefinition as Record<string, unknown>),
  target('chakra', 'chakra', chakraDefinition as Record<string, unknown>),
  target('radix', 'radix', radixDefinition as Record<string, unknown>)
]

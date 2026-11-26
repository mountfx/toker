import { construct, type ConstructData, type ConstructResult } from './construct.ts'
import shadcnDefinition from '../schema/shadcn.schema.json' with { type: 'json' }
import shadcnSchemeDefinition from '../schema/shadcn-scheme.schema.json' with { type: 'json' }
import nuxtUiDefinition from '../schema/nuxt-ui.schema.json' with { type: 'json' }
import chakraDefinition from '../schema/chakra.schema.json' with { type: 'json' }
import radixDefinition from '../schema/radix.schema.json' with { type: 'json' }

/** one built-in schema contract: a ready-made authoring schema (bundled with
 *  the package) plus the metadata its Generate UI needs — which roles are
 *  required, which are optional, and whether the palette carries per-variant
 *  palettes. `construct` runs the full pipeline (§2) with the bundled schema. */
export interface SchemaTarget {
  name: string
  label: string
  /** roles the target's functional surface requires — the Generate UI demands a binding for each */
  required: string[]
  /** roles that may stay unbound — binding one generates its token family */
  optional: string[]
  /** when the target's palette declares per-variant palettes ({light, dark}), their names */
  paletteVariants: string[] | null
  construct(data: ConstructData): ConstructResult
}

interface FamilyTemplate {
  axis: string
  /** the modifier whose contexts receive the generated tokens (default "theme") */
  modifier?: string
  description?: string
  tokens: Record<string, Record<string, { $value: string }>>
}

/** reads the role list and family templates from the resolver document's $extensions */
function readProfile(doc: Record<string, unknown>): {
  roles: string[]
  families: FamilyTemplate[]
  paletteVariants: string[] | null
} {
  const ext = (doc.$extensions as Record<string, Record<string, unknown>> | undefined)?.['dev.toker'] as Record<string, unknown> | undefined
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

/**
 * whether the `{name}` placeholder appears in the document's functional
 * surface — `$value` strings and object keys. Descriptions don't count:
 * prose mentioning a role does not make the role required.
 */
function usesPlaceholder(doc: Record<string, unknown>, name: string): boolean {
  const needle = `{${name}}`
  const walk = (node: unknown): boolean => {
    if (typeof node === 'string') return node.includes(needle)
    if (Array.isArray(node)) return node.some(walk)
    if (typeof node === 'object' && node !== null) {
      return Object.entries(node).some(([key, value]) =>
        key !== 'description' && (key.includes(needle) || walk(value))
      )
    }
    return false
  }
  return walk(doc)
}

function target(name: string, label: string, definition: Record<string, unknown>, constructDocument: (data: ConstructData) => ConstructResult): SchemaTarget {
  const profile = readProfile(definition)
  const mods = modifierNames(definition)
  // the first modifier is the "primary" switch; subsequent modifiers are secondary
  const required = mods.length > 0 ? profile.roles.filter(r => usesPlaceholder(definition, r)) : []
  const optional = profile.roles.filter(r => !required.includes(r))
  return {
    name,
    label,
    required,
    optional,
    paletteVariants: profile.paletteVariants,
    construct: constructDocument
  }
}

/** constructs the resolver document from the bundled shadcn schema — the
 *  shadcn/ui token set: palette schemes, a theme modifier, the `$root`
 *  layout scales (§4.2's source document) */
export function constructShadcn(data: ConstructData): ConstructResult {
  return construct(shadcnDefinition as Record<string, unknown>, data)
}

/** constructs the resolver document from the bundled shadcn-scheme schema —
 *  the multi-scheme variant: every declared scheme renders as its own theme
 *  context, one document carries them all */
export function constructShadcnScheme(data: ConstructData): ConstructResult {
  return construct(shadcnSchemeDefinition as Record<string, unknown>, data)
}

/** constructs the resolver document from the bundled nuxt-ui schema */
export function constructNuxtUi(data: ConstructData): ConstructResult {
  return construct(nuxtUiDefinition as Record<string, unknown>, data)
}

/** constructs the resolver document from the bundled chakra schema — the
 *  semantic-roles-first contract: family templates generate one token group
 *  per bound role (§1.1) */
export function constructChakra(data: ConstructData): ConstructResult {
  return construct(chakraDefinition as Record<string, unknown>, data)
}

/** constructs the resolver document from the bundled radix schema — the
 *  radix-ui color contract with its 12-step scales and alpha steps */
export function constructRadix(data: ConstructData): ConstructResult {
  return construct(radixDefinition as Record<string, unknown>, data)
}

/** the five built-in schema contracts — `shadcn`, `shadcn-scheme`, `nuxt-ui`,
 *  `chakra`, `radix` — each bundled with its schema, scales declaration and
 *  profile. For a statically known contract call {@linkcode schemas.shadcn}
 *  & co. directly; enumerate this when the consumer discovers targets at
 *  runtime. Both views compose from the same functions — they cannot drift. */
export const schemaTargets: SchemaTarget[] = [
  target('shadcn', 'shadcn', shadcnDefinition as Record<string, unknown>, constructShadcn),
  target('shadcn-scheme', 'shadcn-scheme', shadcnSchemeDefinition as Record<string, unknown>, constructShadcnScheme),
  target('nuxt-ui', 'nuxt-ui', nuxtUiDefinition as Record<string, unknown>, constructNuxtUi),
  target('chakra', 'chakra', chakraDefinition as Record<string, unknown>, constructChakra),
  target('radix', 'radix', radixDefinition as Record<string, unknown>, constructRadix)
]

/** construct the resolver document from one bundled schema contract — the
 *  same pipeline as {@linkcode construct}, with the contract's schema and
 *  profile as the authoring artifact (§2). Pure; issues on the result, never
 *  throws. */
export const schemas: {
  /** shadcn/ui — the single-scheme token set */
  shadcn(data: ConstructData): ConstructResult
  /** shadcn/ui with one theme context per declared scheme */
  shadcnScheme(data: ConstructData): ConstructResult
  /** nuxt-ui's token contract */
  nuxtUi(data: ConstructData): ConstructResult
  /** chakra-ui's semantic-roles contract */
  chakra(data: ConstructData): ConstructResult
  /** radix-ui's color contract */
  radix(data: ConstructData): ConstructResult
} = {
  shadcn: constructShadcn,
  shadcnScheme: constructShadcnScheme,
  nuxtUi: constructNuxtUi,
  chakra: constructChakra,
  radix: constructRadix
}

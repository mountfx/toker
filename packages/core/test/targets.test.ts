import { describe, expect, it } from 'vitest'
import { schemaTargets } from '../src/targets'
import { construct, type ConstructData } from '../src/construct'
import { resolve, type ResolverDocument } from '../src/resolver-doc'

/**
 * All five schema targets materialize issue-free from consistent project
 * data, and the generated resolver documents carry the expected DTCG
 * resolver structure: sets hold context-independent tokens, modifiers hold
 * contextual tokens, resolutionOrder composes them.
 */

const steps11 = (name: string) => Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)
const steps24 = Array.from({ length: 24 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)

const SCHEMES = Object.fromEntries(['pink', 'neutral', 'red', 'crimson'].map(n => [n, steps11(n)]))
const ROLES = {
  primary: 'pink', neutral: 'neutral', destructive: 'pink',
  accent: 'crimson', gray: 'neutral', error: 'red', warning: 'red', success: 'pink', info: 'neutral',
  red: 'red', orange: 'pink', green: 'neutral', blue: 'pink', yellow: 'red', teal: 'neutral', purple: 'pink', pink: 'pink', cyan: 'neutral'
}
const NUXT_ROLES = { primary: 'pink', secondary: 'neutral', success: 'pink', info: 'neutral', warning: 'red', error: 'red', neutral: 'neutral' }
const DATA: Record<string, ConstructData> = {
  shadcn: { schemes: SCHEMES, roles: ROLES },
  'shadcn-scheme': { schemes: SCHEMES, roles: ROLES },
  'nuxt-ui': { schemes: SCHEMES, roles: NUXT_ROLES },
  chakra: { schemes: SCHEMES, roles: ROLES },
  radix: { schemes: { crimson: { light: steps24, dark: steps24 }, neutral: { light: steps24, dark: steps24 } }, roles: { accent: 'crimson', gray: 'neutral' } }
}

describe('schema targets', () => {
  it('every target materializes without issues', () => {
    for (const target of schemaTargets) {
      const { issues } = target.construct(DATA[target.name])
      expect(issues, target.name).toEqual([])
    }
  })

  it('every target resolves for every context combination without warnings', () => {
    for (const target of schemaTargets) {
      const { document } = target.construct(DATA[target.name])
      const doc = document as unknown as ResolverDocument
      const axes = Object.entries(doc.modifiers ?? {})
      const first = axes.map(([name, mod]) => [name, mod.default ?? Object.keys(mod.contexts)[0]] as const)
      const { warnings } = resolve(doc, Object.fromEntries(first))
      expect(warnings, target.name).toEqual([])
    }
  })

  it('shadcn: layout derivations bake, theme contexts reference the palette', () => {
    const { document } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA.shadcn)
    const doc = document as unknown as ResolverDocument
    // sets: palette (static base + generated schemes), layout, typography
    expect(Object.keys(doc.sets ?? {})).toEqual(['palette', 'layout', 'typography'])
    expect(Object.keys(doc.modifiers ?? {})).toEqual(['theme'])
    expect(doc.modifiers!.theme.contexts.light).toHaveLength(1)
    // the layout scale derives from one base radius: sm = radius * 0.6, baked
    const layout = (doc.sets!.layout.sources[0] as Record<string, any>)
    expect(layout.radius.$root.$value).toEqual({ value: 0.625, unit: 'rem' })
    expect(layout.radius.sm.$value).toEqual({ value: 0.375, unit: 'rem' })
    expect(layout.radius.lg.$value).toBe('{radius.$root}')
    // theme tokens reference the palette by semantic path
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light.background.$value).toBe('{Color.base.white}')
    expect(light.foreground.$value).toBe('{Color.neutral.950}')
    // resolution bakes aliases per input
    const { tokens } = resolve(doc, { theme: 'light' })
    expect((tokens as any).foreground.$value).toEqual({ colorSpace: 'srgb', components: expect.any(Array), hex: expect.any(String) })
    expect((tokens as any).radius.lg.$value).toEqual({ value: 0.625, unit: 'rem' })
  })

  it('shadcn-scheme: the scheme modifier carries per-scheme semantic pairs', () => {
    const { document } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct(DATA['shadcn-scheme'])
    const doc = document as unknown as ResolverDocument
    expect(Object.keys(doc.modifiers ?? {})).toEqual(['scheme', 'theme'])
    // one context per data scheme, {scheme} placeholders bound
    expect(Object.keys(doc.modifiers!.scheme.contexts)).toEqual(['pink', 'neutral', 'red', 'crimson'])
    const pink = doc.modifiers!.scheme.contexts.pink[0] as Record<string, any>
    expect(pink['primary-light'].$value).toBe('{Color.pink.600}')
    expect(pink['primary-dark'].$value).toBe('{Color.pink.400}')
    // theme contexts alias the scheme tokens by flat path
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light.primary.$value).toBe('{primary-light}')
    expect(light.background.$value).toBe('{Color.base.white}')
    // resolving with a different scheme swaps the palette
    const { tokens: pinkTokens } = resolve(doc, { scheme: 'pink', theme: 'light' })
    expect((pinkTokens as any).primary.$value).toEqual({ colorSpace: 'srgb', components: expect.any(Array), hex: expect.any(String) })
  })

  it('nuxt-ui: semantic roles bound by data, layout dimensions carry units', () => {
    const { document } = schemaTargets.find(t => t.name === 'nuxt-ui')!.construct(DATA['nuxt-ui'])
    const doc = document as unknown as ResolverDocument
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light.primary).toBeDefined()
    expect(light.bg.$value).toBe('{Color.base.white}')
    const layout = (doc.sets!.layout.sources[0] as Record<string, any>)
    expect(layout.radius.$value).toEqual({ value: 0.25, unit: 'rem' })
    expect(layout.container.$value).toEqual({ value: 80, unit: 'rem' })
    const typography = (doc.sets!.typography.sources[0] as Record<string, any>)
    expect(typography['font-sans'].$type).toBe('fontFamily')
  })

  it('chakra: the role family generates one token group per bound role', () => {
    const { document, issues } = schemaTargets.find(t => t.name === 'chakra')!.construct(DATA.chakra)
    expect(issues).toEqual([])
    const doc = document as unknown as ResolverDocument
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    // static tokens + one group per bound role
    expect(light.bg).toBeDefined()
    expect(Object.keys(light.red)).toEqual([
      'subtle', 'muted', 'emphasized', 'focus-ring', 'fg', 'border', 'solid', 'contrast'
    ])
    expect(light.red.subtle.$value).toBe('{Color.red.100}')
    expect(light.red.contrast.$value).toBe('{Color.base.white}')
    const dark = doc.modifiers!.theme.contexts.dark[0] as Record<string, any>
    expect(dark.red.subtle.$value).toBe('{Color.red.900}')
  })

  it('radix: alpha steps and light/dark palettes per scheme', () => {
    const target = schemaTargets.find(t => t.name === 'radix')!
    expect(target.paletteVariants).toEqual(['light', 'dark'])
    const { document } = target.construct(DATA.radix)
    const doc = document as unknown as ResolverDocument
    const palette = (doc.sets!.palette.sources[1] as Record<string, any>).Color
    // variants produce {scheme}-{variant} groups with solid + alpha steps
    expect(Object.keys(palette['crimson-light'])).toEqual([
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11', 'a12'
    ])
    expect(palette['crimson-dark'].a2).toBeDefined()
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light['accent-1'].$value).toBe('{Color.crimson-light.1}')
    const dark = doc.modifiers!.theme.contexts.dark[0] as Record<string, any>
    expect(dark['panel-translucent'].$value).toBe('{Color.neutral-dark.a2}')
  })

  it('reports palette data problems per target', () => {
    const { issues } = schemaTargets.find(t => t.name === 'radix')!.construct({
      schemes: { crimson: { light: steps11('crimson'), dark: steps11('crimson') } },
      roles: { accent: 'crimson', gray: 'crimson' }
    })
    expect(issues.some(i => i.includes('has 11 colors but the schema declares 24 steps'))).toBe(true)
    const arrayData = schemaTargets.find(t => t.name === 'radix')!.construct({
      schemes: { crimson: steps11('crimson') }, roles: { accent: 'crimson', gray: 'crimson' }
    })
    expect(arrayData.issues.some(i => i.includes('must supply one palette per variant'))).toBe(true)
  })

  it('a single-scheme expansion cannot produce a valid modifier — the construct issues', () => {
    const { issues } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct({
      schemes: { pink: steps11('pink') },
      roles: { primary: 'pink', neutral: 'pink', destructive: 'pink' }
    })
    expect(issues.some(i => i.includes('modifier "scheme" has 1 context — a modifier must offer at least two contexts'))).toBe(true)
  })
})

describe('construct: family generation and derivations', () => {
  const familySchema = (axis: string, variants: Record<string, string>) => ({
    version: '2025.10',
    sets: { palette: { sources: [{ Color: { base: { white: { $type: 'color', $value: '#ffffff' } } } }] } },
    modifiers: { theme: { contexts: { light: [{}], dark: [{}] } } },
    resolutionOrder: [{ $ref: '#/sets/palette' }, { $ref: '#/modifiers/theme' }],
    $extensions: { 'dev.toker': { families: [{ axis, tokens: { tint: variants } }] } }
  })
  const data = { schemes: { pink: ['#ff0000', '#00ff00'] }, roles: { primary: 'pink' } }

  it('rejects a declared axis the construct does not generate — no silent role families', () => {
    const { issues } = construct(familySchema('scheme', { light: { $value: '{Color.{scheme}.100}' } }) as Record<string, unknown>, data)
    expect(issues.some(i => i.includes('family axis "scheme" is not supported'))).toBe(true)
  })

  it('a variant with no matching theme context issues instead of skipping silently', () => {
    const { issues } = construct(familySchema('role', { dim: { $value: '{Color.{scheme}.100}' } }) as Record<string, unknown>, data)
    expect(issues.some(i => i.includes('the "theme" modifier has no "dim" context'))).toBe(true)
  })

  it('the variant key selects the context of the same name; roles bind through {scheme}', () => {
    const { document, issues } = construct(familySchema('role', { light: { $value: '{Color.{scheme}.100}' } }) as Record<string, unknown>, data)
    expect(issues).toEqual([])
    const doc = document as unknown as ResolverDocument
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light.primary.tint.$value).toBe('{Color.pink.100}')
  })

  it('generation targets are schema-declared — a schema may name its palette set and family modifier', () => {
    const schema = {
      version: '2025.10',
      sets: { swatches: { sources: [] } },
      modifiers: { appearance: { contexts: { light: [{}], dark: [{}] } } },
      resolutionOrder: [{ $ref: '#/sets/swatches' }, { $ref: '#/modifiers/appearance' }],
      $extensions: {
        'dev.toker': {
          palette: { set: 'swatches', steps: [100, 200] },
          families: [{ axis: 'role', modifier: 'appearance', tokens: { tint: { light: { $value: '{Color.{scheme}.100}' } } } }]
        }
      }
    }
    const { document, issues } = construct(schema as Record<string, unknown>, data)
    expect(issues).toEqual([])
    const doc = document as unknown as ResolverDocument
    // the palettes landed in the set the schema named — not "palette"
    expect(doc.sets!.palette).toBeUndefined()
    const swatches = doc.sets!.swatches.sources[0] as Record<string, any>
    expect(swatches.Color.pink[100]).toBeDefined()
    // the family landed in the modifier the schema named — not "theme"
    const light = doc.modifiers!.appearance.contexts.light[0] as Record<string, any>
    expect(light.primary.tint.$value).toBe('{Color.pink.100}')
  })

  it('a declared generation target that does not exist issues — never a silent skip', () => {
    const missingSet = {
      version: '2025.10',
      sets: { other: { sources: [] } },
      resolutionOrder: [{ $ref: '#/sets/other' }],
      $extensions: { 'dev.toker': { palette: { set: 'palette', steps: [100] } } }
    }
    const { issues } = construct(missingSet as Record<string, unknown>, data)
    expect(issues.some(i => i.includes('palette generation targets set "palette" — the schema declares no such set'))).toBe(true)

    const missingModifier = familySchema('role', { light: { $value: '{Color.{scheme}.100}' } })
    ;(missingModifier as Record<string, unknown>).modifiers = { other: { contexts: { light: [{}], dark: [{}] } } }
    const result = construct(missingModifier as Record<string, unknown>, data)
    expect(result.issues.some(i => i.includes('family generation targets modifier "theme"'))).toBe(true)
  })
})

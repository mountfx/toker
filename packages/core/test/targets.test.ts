import { describe, expect, it } from 'vitest'
import { schemaTargets } from '../src/targets'
import type { ConstructData } from '../src/construct'
import { EXT_KEY } from '../src/tree'

/**
 * All five schema targets materialize issue-free from consistent project
 * data, and the generated trees carry the expected DTCG shapes.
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

  it('shadcn: derived radius scale, theme pairs, mode maps', () => {
    const { tree } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA.shadcn)
    const layout = tree.Layout as Record<string, any>
    // shadcn's radius scale derives from one base radius: sm = radius * 0.6
    expect(layout.radius.$value).toEqual({ value: 10, unit: 'px' })
    expect(layout['radius-sm'].$value).toEqual({ value: 6, unit: 'px' })
    expect(layout['radius-sm'].$extensions[EXT_KEY].formula).toBe('{Layout.radius} * 0.6')
    expect(layout['radius-lg'].$value).toBe('{Layout.radius}')
    // theme pairs are suffix-materialized, mode tokens are per-mode maps
    expect((tree.Theme as any)['background-light'].$value).toBe('{Color.base.white}')
    expect((tree.Mode as any).background.$extensions[EXT_KEY].modeMap).toBe(true)
    expect((tree.Mode as any).background.dark.$value).toBe('{Theme.background-dark}')
    // mode names are the axis values verbatim
    expect((tree.Mode as any).$extensions[EXT_KEY].modes).toEqual(['light', 'dark'])
  })

  it('shadcn-scheme: the Scheme scope switches schemes via figma modes', () => {
    const { tree } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct(DATA['shadcn-scheme'])
    const scheme = tree.Scheme as any
    expect(scheme.$extensions[EXT_KEY].modes).toEqual(['pink', 'neutral', 'red', 'crimson'])
    expect(scheme.$extensions[EXT_KEY].dimensions).toMatchObject({
      scheme: { resolve: 'mode' },
      theme: { resolve: 'name' }
    })
    // primary-light holds one value per scheme — the designer switches per frame
    expect(scheme['primary-light'].$extensions[EXT_KEY].modeMap).toBe(true)
    expect(scheme['primary-light'].pink.$value).toBe('{Color.pink.600}')
    // Mode switches light/dark across both layers
    expect((tree.Mode as any).primary.light.$value).toBe('{Scheme.primary-light}')
    expect((tree.Mode as any).background.light.$value).toBe('{Theme.background-light}')
  })

  it('nuxt-ui: semantic roles bound by data, layout dimensions carry units', () => {
    const { tree } = schemaTargets.find(t => t.name === 'nuxt-ui')!.construct(DATA['nuxt-ui'])
    expect((tree.Theme as any)['primary-light'].$value).toBe('{Color.pink.500}')
    expect(tree.Layout?.radius.$value).toEqual({ value: 4, unit: 'px' })
    expect(tree.Typography?.['font-sans'].$type).toBe('fontFamily')
  })

  it('chakra: the role family generates one token set per bound role', () => {
    const { tree, issues } = schemaTargets.find(t => t.name === 'chakra')!.construct(DATA.chakra)
    expect(issues).toEqual([])
    const theme = tree.Theme as any
    // static tokens + one group per bound role (user-added roles included)
    expect(theme['bg-light']).toBeDefined()
    expect(Object.keys(theme.red)).toEqual([
      'subtle-light', 'subtle-dark', 'muted-light', 'muted-dark', 'emphasized-light', 'emphasized-dark',
      'focus-ring-light', 'focus-ring-dark', 'fg-light', 'fg-dark', 'border-light', 'border-dark',
      'solid-light', 'solid-dark', 'contrast-light', 'contrast-dark'
    ])
    expect(theme.red['subtle-light'].$value).toBe('{Color.red.100}')
    expect(theme.red['contrast-light'].$value).toBe('{Color.base.white}')
    // the mode family addresses the role names through {role}
    expect((tree.Mode as any).red.subtle.light.$value).toBe('{Theme.red.subtle-light}')
    // every declared role is family-driven → optional
    const target = schemaTargets.find(t => t.name === 'chakra')!
    expect(target.required).toEqual(['error', 'gray', 'info', 'success', 'warning'])
    expect(target.optional).toContain('red')
    expect(target.optional).toContain('cyan')
  })

  it('radix: alpha steps and light/dark palettes per scheme', () => {
    const target = schemaTargets.find(t => t.name === 'radix')!
    expect(target.schemesVariants).toEqual(['light', 'dark'])
    const { tree } = target.construct(DATA.radix)
    const color = tree.Color as any
    // variants produce {scheme}-{variant} groups with solid + alpha steps
    expect(Object.keys(color['crimson-light'])).toEqual([
      '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9', 'a10', 'a11', 'a12'
    ])
    expect(color['crimson-dark'].a2).toBeDefined()
    expect((tree.Theme as any)['accent-1-light'].$value).toBe('{Color.crimson-light.1}')
    expect((tree.Theme as any)['panel-translucent-dark'].$value).toBe('{Color.neutral-dark.a2}')
  })

  it('reports palette data problems per target', () => {
    const { issues } = schemaTargets.find(t => t.name === 'radix')!.construct({
      schemes: { crimson: { light: steps11('crimson'), dark: steps11('crimson') } },
      roles: { accent: 'crimson', gray: 'crimson' }
    })
    expect(issues.some(i => i.includes('has 11 colors but the schema defines 24 steps'))).toBe(true)
    const arrayData = schemaTargets.find(t => t.name === 'radix')!.construct({
      schemes: { crimson: steps11('crimson') }, roles: { accent: 'crimson', gray: 'crimson' }
    })
    expect(arrayData.issues.some(i => i.includes('must supply one palette per variant'))).toBe(true)
  })
})

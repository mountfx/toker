import { describe, expect, it } from 'vitest'
import { construct, roleSplit, type ConstructData } from '../src/construct'
import { parseDefinition } from '../src/schema'
import type { TreeToken } from '../src/tree'

const PALETTES = {
  pink: ['#fcf6ff', '#f8eaff', '#f1d7ff', '#e8baff', '#dc94fe', '#c776ed', '#ad5cd1', '#8e48ae', '#743b8d', '#5f3273', '#3b1d48'],
  neutral: ['#f8f7f8', '#efeef0', '#e2dfe3', '#cecacf', '#b6aeb9', '#9f95a3', '#867d89', '#6d6571', '#5a535c', '#4a434d', '#2f2831']
}
const ROLES = { primary: 'pink', neutral: 'neutral', destructive: 'pink' }
const PALETTES3 = {
  pink: ['#fcf6ff', '#c776ed', '#3b1d48'],
  neutral: ['#f8f7f8', '#9f95a3', '#2f2831']
}
const DATA: ConstructData = { schemes: PALETTES3, roles: ROLES }

const SHADCN = {
  version: 2,
  name: 'shadcn',
  roles: ['primary', 'neutral'],
  Color: {
    base: { white: { $type: 'color', $value: '#ffffff' } },
    scheme: { $family: { dimension: 'scheme', steps: [50, 600, 950] } }
  },
  Theme: {
    background: { $type: 'color', $variants: { theme: {
      light: { $value: '{Color.base.white}' },
      dark: { $value: '{Color.{neutral}.950}' } } } }
  },
  Mode: {
    $dimensions: { theme: ['light', 'dark'] },
    background: { $type: 'color', $value: '{Theme.background-{theme}}' }
  },
  Layout: {
    radius: { $type: 'dimension', $value: { value: 10, unit: 'px' } },
    'radius-sm': { $type: 'dimension', $value: '{Layout.radius} * 0.6' }
  }
}

describe('construct', () => {
  it('expands scheme families into DTCG color tokens', () => {
    const { tree, issues } = construct(SHADCN, DATA)
    expect(issues).toEqual([])
    const pink = (tree.Color as Record<string, Record<string, TreeToken>>).pink
    expect(Object.keys(pink)).toEqual(['50', '600', '950'])
    expect(pink['50']).toMatchObject({
      $type: 'color',
      $value: { colorSpace: 'srgb', components: [0.9882352941176471, 0.9647058823529412, 1], hex: '#fcf6ff' }
    })
  })

  it('materializes token-local variant axes as suffix names', () => {
    const { tree } = construct(SHADCN, DATA)
    const theme = tree.Theme as Record<string, unknown>
    expect(Object.keys(theme).filter(k => !k.startsWith('$')).sort()).toEqual(['background-dark', 'background-light'])
    expect(theme['background-light']).toMatchObject({ $type: 'color', $value: '{Color.base.white}' })
    expect(theme['background-dark']).toMatchObject({ $type: 'color', $value: '{Color.neutral.950}' })
  })

  it('instantiates the scope\'s first axis as figma modes and marks mode maps', () => {
    const { tree } = construct(SHADCN, DATA)
    const mode = tree.Mode as Record<string, any>
    expect(mode.$extensions['dev.token-schema'].modes).toEqual(['light', 'dark'])
    expect(mode.$extensions['dev.token-schema'].dimensions).toEqual({
      theme: { resolve: 'mode', values: ['light', 'dark'] }
    })
    expect(mode.background.$extensions['dev.token-schema'].modeMap).toBe(true)
    expect(mode.background.light).toMatchObject({ $type: 'color', $value: '{Theme.background-light}' })
    expect(mode.background.dark).toMatchObject({ $type: 'color', $value: '{Theme.background-dark}' })
  })

  it('evaluates math expressions to literals and records the formula', () => {
    const { tree } = construct(SHADCN, DATA)
    expect(tree.Layout?.['radius-sm']).toEqual({
      $type: 'dimension',
      $value: { value: 6, unit: 'px' },
      $extensions: { 'dev.token-schema': { formula: '{Layout.radius} * 0.6' } }
    })
  })

  it('resolves {role} placeholders through the data bindings', () => {
    const { tree } = construct(SHADCN, DATA)
    expect(tree.Theme?.['background-dark']).toMatchObject({ $value: '{Color.neutral.950}' })
  })

  it('reports unbound roles, broken references, cycles and bad palettes as issues', () => {
    const unbound = construct(SHADCN, { schemes: PALETTES3, roles: {} })
    expect(unbound.issues.some(i => i.includes('role "{neutral}" has no binding'))).toBe(true)

    const broken = construct({
      version: 2, name: 'x',
      A: { a: { $value: '{B.missing}' } }
    }, DATA)
    expect(broken.issues.some(i => i.includes('resolves to nothing'))).toBe(true)

    const cyclic = construct({
      version: 2, name: 'x',
      A: { a: { $value: '{A.b}' }, b: { $value: '{A.a}' } }
    }, DATA)
    expect(cyclic.issues.filter(i => i.includes('circular reference')).length).toBe(2)

    const badPalette = construct(SHADCN, { schemes: { pink: ['#ff0000'], neutral: PALETTES3.neutral }, roles: { ...ROLES, accent: 'crimson' } })
    expect(badPalette.issues.some(i => i.includes('has 1 colors but the schema defines 3 steps'))).toBe(true)
    expect(badPalette.issues.some(i => i.includes('is bound to "crimson" — no such scheme'))).toBe(true)
  })

  it('rejects nested scopes, nested families, top-level families and bad names', () => {
    const nestedScope = construct({
      version: 2, name: 'x',
      A: { $dimensions: { theme: ['light'] }, B: { $dimensions: { other: ['x'] }, c: { $value: 1 } } }
    }, DATA)
    expect(nestedScope.issues.some(i => i.includes('scopes cannot nest'))).toBe(true)

    const topLevelFamily = construct({
      version: 2, name: 'x',
      scheme: { $family: { dimension: 'scheme', steps: [50] } }
    }, DATA)
    expect(topLevelFamily.issues.some(i => i.includes('cannot be a top-level collection'))).toBe(true)

    const badName = construct({
      version: 2, name: 'x',
      A: { 'a.b': { $value: 1 } }
    }, DATA)
    expect(badName.issues.some(i => i.includes('must not start with "$" or contain'))).toBe(true)

    const inconsistent = construct({
      version: 2, name: 'x',
      A: { $dimensions: { theme: ['light', 'dark'] }, a: { $value: 1 } },
      B: { $dimensions: { theme: ['light'] }, b: { $value: 1 } }
    }, DATA)
    expect(inconsistent.issues.some(i => i.includes('different values elsewhere'))).toBe(true)
  })

  it('collapses identical per-mode values to a plain token', () => {
    const { tree } = construct({
      version: 2, name: 'x',
      Mode: {
        $dimensions: { theme: ['light', 'dark'] },
        same: { $type: 'number', $value: 8 }
      }
    }, DATA)
    expect(tree.Mode?.same).toEqual({ $type: 'number', $value: 8 })
  })

  it('evaluates color ops and records the op as provenance', () => {
    const { tree, issues } = construct({
      version: 2, name: 'x',
      Color: {
        a: { $type: 'color', $value: '#ff0000' },
        b: { $type: 'color', $value: '#0000ff' },
        mixed: { $type: 'color', $value: { $op: 'mix', a: '{Color.a}', b: '{Color.b}', t: 0.5 } },
        soft: { $type: 'color', $value: { $op: 'alpha', color: '{Color.a}', amount: 0.5 } }
      }
    }, DATA)
    expect(issues).toEqual([])
    const mixed = (tree.Color as Record<string, TreeToken>).mixed.$value as { components: number[] }
    // oklab midpoint of red and blue — the green channel dips, red stays high
    expect(mixed.components[0]).toBeGreaterThan(0.3)
    expect(mixed.components[0]).toBeLessThan(0.8)
    expect(mixed.components[1]).toBeLessThan(0.5)
    expect((tree.Color as Record<string, TreeToken>).soft.$value).toMatchObject({ alpha: 0.5 })
    expect((tree.Color as Record<string, TreeToken>).mixed.$extensions?.['dev.token-schema']?.colorOp).toMatchObject({ $op: 'mix', t: 0.5 })
  })

  it('accepts references to per-mode tokens (figma aliases resolve per the target\'s modes)', () => {
    const { issues } = construct({
      version: 2, name: 'x',
      Mode: {
        $dimensions: { theme: ['light', 'dark'] },
        a: { $type: 'number', $value: 1 }
      },
      B: { ref: { $value: '{Mode.a}' } }
    }, DATA)
    expect(issues).toEqual([])
  })
})

describe('roleSplit', () => {
  it('counts placeholders outside data contexts as required; family-driven roles are optional', () => {
    const def = parseDefinition(SHADCN)
    expect(def.ok).toBe(true)
    if (def.ok) {
      expect(roleSplit(def.definition)).toEqual({ required: ['neutral'], optional: ['primary'] })
    }
  })

  it('skips {role}/{scheme} inside role families and math references entirely', () => {
    const def = parseDefinition({
      version: 2, name: 'x',
      roles: ['gray', 'red'],
      Color: {
        scheme: { $family: { dimension: 'scheme', steps: [50, 600] } },
        role: { $family: { dimension: 'role', tokens: {
          solid: { $type: 'color', $value: '{Color.{scheme}.600}' }
        } } }
      },
      Theme: {
        'radius-sm': { $type: 'dimension', $value: '{Layout.radius} * 0.6' },
        accent: { $type: 'color', $value: '{Color.{red}.600}' }
      },
      Layout: { radius: { $type: 'dimension', $value: { value: 10, unit: 'px' } } }
    })
    expect(def.ok).toBe(true)
    if (def.ok) {
      expect(roleSplit(def.definition)).toEqual({ required: ['red'], optional: ['gray'] })
    }
  })
})

describe('parseDefinition', () => {
  it('normalizes hex strings to the DTCG color object form', () => {
    const def = parseDefinition({
      version: 2, name: 'x',
      A: { a: { $type: 'color', $value: '#fcf6ff' }, t: { $type: 'color', $value: '#ffffff00' } }
    })
    expect(def.ok).toBe(true)
    if (def.ok) {
      const a = (def.definition.A as Record<string, never> & Record<string, { $value: unknown }>).a
      expect(a.$value).toEqual({ colorSpace: 'srgb', components: [0.9882352941176471, 0.9647058823529412, 1], hex: '#fcf6ff' })
      const t = (def.definition.A as Record<string, { $value: unknown }>).t
      expect(t.$value).toMatchObject({ components: [1, 1, 1], alpha: 0 })
    }
  })

  it('rejects invalid definitions with a useful message', () => {
    expect(parseDefinition({ version: 1, name: 'x' }).ok).toBe(false)
    // an unknown color op fails the value union (and per DTCG, an object
    // without $value is a group — { $type } alone is a legal empty group)
    expect(parseDefinition({ version: 2, name: 'x', A: { a: { $value: { $op: 'bogus' } } } }).ok).toBe(false)
    // a dimension token with a non-expression string passes zod but fails at construct time
    const dim = parseDefinition({ version: 2, name: 'x', A: { a: { $type: 'dimension', $value: 'oops text' } } })
    expect(dim.ok).toBe(true)
  })
})

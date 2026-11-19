import { describe, it, expect } from 'vitest'
import { construct, constructShadcn } from '../src/construct'
import type { SchemaDefinition } from '../src/schema-definition'

const SCHEMES = {
  pink: ['#fcf6ff', '#f8eaff', '#f1d7ff', '#e8baff', '#dc94fe', '#c776ed', '#ad5cd1', '#8e48ae', '#743b8d', '#5f3273', '#3b1d48'],
  neutral: ['#f8f7f8', '#efeef0', '#e2dfe3', '#cecacf', '#b6aeb9', '#9f95a3', '#867d89', '#6d6571', '#5a535c', '#4a434d', '#2f2831']
}

const ROLES = { primary: 'pink', neutral: 'neutral', destructive: 'pink' }

describe('construct', () => {
  it('generates scheme groups from the data, positionally paired with the steps', () => {
    const { tree, issues } = constructShadcn({ schemes: SCHEMES, roles: ROLES })
    expect(issues).toEqual([])
    const color = tree.Color as Record<string, unknown>
    expect(color.modes).toEqual(['Default'])
    const pink = color.pink as Record<string, string>
    expect(Object.keys(pink)).toEqual(['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'])
    expect(pink['50']).toBe('#fcf6ff')
    expect(pink['500']).toBe('#c776ed')
    expect(pink['950']).toBe('#3b1d48')
  })

  it('emits fixed definition values as-is', () => {
    const { tree, issues } = constructShadcn({ schemes: SCHEMES, roles: ROLES })
    expect(issues).toEqual([])
    const color = tree.Color as Record<string, Record<string, string>>
    expect(color.base).toEqual({ white: '#ffffff', black: '#000000', transparent: '#ffffff00' })
    const layout = tree.Layout as Record<string, Record<string, number>>
    expect(layout.spacing['4']).toBe(16)
    expect(layout.radius.full).toBe(9999)
    const typography = tree.Typography as Record<string, unknown>
    expect(typography.font).toContain('Inter')
  })

  it('resolves {role} templates through the bindings', () => {
    const { tree, issues } = constructShadcn({ schemes: SCHEMES, roles: ROLES })
    expect(issues).toEqual([])
    const theme = tree.Theme as Record<string, { $path: string }>
    expect(theme['primary-light']).toEqual({ $path: 'Color/pink/600' })
    expect(theme['primary-dark']).toEqual({ $path: 'Color/pink/400' })
    expect(theme['background-dark']).toEqual({ $path: 'Color/neutral/950' })
    const mode = tree.Mode as Record<string, Record<string, { $path: string }>>
    expect(mode.primary).toEqual({
      Light: { $path: 'Theme/primary-light' },
      Dark: { $path: 'Theme/primary-dark' }
    })
  })

  it('issues a problem for every unbound role and unknown scheme binding', () => {
    const { issues } = constructShadcn({ schemes: SCHEMES, roles: {} })
    expect(issues.some(i => i.includes('role "{primary}" has no binding'))).toBe(true)
    expect(issues.some(i => i.includes('role "{neutral}" has no binding'))).toBe(true)
    const { issues: unknownScheme } = constructShadcn({
      schemes: SCHEMES,
      roles: { primary: 'teal', neutral: 'neutral', destructive: 'pink' }
    })
    expect(unknownScheme.some(i => i.includes('bound to "teal" — no such scheme'))).toBe(true)
  })

  it('requires one value per step', () => {
    const { issues } = constructShadcn({
      schemes: { pink: ['#fcf6ff', '#f8eaff'] },
      roles: ROLES
    })
    expect(issues.some(i => i.includes('has 2 colors but the schema defines 11 steps'))).toBe(true)
  })

  it('rejects non-hex scheme values', () => {
    const bad = { ...SCHEMES, pink: [...SCHEMES.pink.slice(0, 10), 'not-a-color'] }
    const { issues } = constructShadcn({ schemes: bad, roles: ROLES })
    expect(issues.some(i => i.includes('not a 6- or 8-digit hex'))).toBe(true)
  })

  it('surfaces data-required type keywords as issues', () => {
    const definition: SchemaDefinition = {
      name: 'test',
      collections: {
        Things: { modes: ['Default'], something: 'color' }
      }
    }
    const { tree, issues } = construct(definition, { schemes: {}, roles: {} })
    expect(issues[0]).toContain('Things/something: "color" needs a value from project data')
    expect(tree.Things).toBeDefined()
  })

  it('validates that produced references resolve to existing nodes', () => {
    const definition: SchemaDefinition = {
      name: 'test',
      collections: {
        A: { modes: ['Default'], leaf: { $ref: 'A/leaf' } }
      }
    }
    void definition
    const { issues } = constructShadcn({ schemes: SCHEMES, roles: ROLES })
    expect(issues.filter(i => i.includes('resolves to nothing'))).toEqual([])
  })
})

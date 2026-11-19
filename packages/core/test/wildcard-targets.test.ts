import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { construct, constructShadcn } from '../src/construct'
import { schemaTargets } from '../src/targets'
import type { SchemaDefinition } from '../src/schema-definition'

const chakraPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'chakra.schema.json')
const chakra = JSON.parse(readFileSync(chakraPath, 'utf8'))

const radixPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'radix.schema.json')
const radix = JSON.parse(readFileSync(radixPath, 'utf8'))

const CHAKRA_SCHEMES: Record<string, string[]> = Object.fromEntries(
  ['gray', 'red', 'orange', 'green', 'blue', 'yellow', 'teal', 'purple', 'pink', 'cyan'].map(name => [
    name,
    Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)
  ])
)

const CHAKRA_ROLES: Record<string, string> = Object.fromEntries(
  chakra.roles.map(role => [role, role === 'error' ? 'red' : role === 'warning' ? 'orange' : role === 'success' ? 'green' : role === 'info' ? 'blue' : role])
)

describe('the {*} wildcard template', () => {
  const definition: SchemaDefinition = {
    name: 'test',
    roles: ['brand'],
    collections: {
      Theme: {
        modes: ['Default'],
        '*-subtle-light': { $ref: 'Color/{*}/100' },
        '*-contrast-light': { $ref: 'Color/base/white' },
        'brand-subtle-light': { $ref: 'Color/{brand}/400' }
      },
      Color: { modes: ['Default'], base: { white: '#ffffff' }, schemes: { steps: [100, 400] } }
    }
  }

  it('expands one token per bound role, resolving values through the bindings', () => {
    const { tree, issues } = construct(definition, {
      schemes: { crimson: ['#aa0000', '#cc0000'] },
      roles: { brand: 'crimson' }
    })
    expect(issues).toEqual([])
    const theme = tree.Theme as Record<string, unknown>
    expect(Object.keys(theme).filter(k => k !== 'modes').sort()).toEqual(['brand-contrast-light', 'brand-subtle-light'])
    // the specific key wins over the wildcard expansion
    expect(theme['brand-subtle-light']).toEqual({ $path: 'Color/crimson/400' })
    expect(theme['brand-contrast-light']).toEqual({ $path: 'Color/base/white' })
  })

  it('lets specific keys override expansions regardless of order', () => {
    const withOverride: SchemaDefinition = {
      ...definition,
      collections: {
        ...definition.collections,
        Theme: {
          modes: ['Default'],
          '*-subtle-light': { $ref: 'Color/{*}/100' },
          'brand-subtle-light': { $ref: 'Color/{brand}/400' }
        }
      }
    }
    const { tree, issues } = construct(withOverride, {
      schemes: { crimson: ['#aa0000', '#cc0000'] },
      roles: { brand: 'crimson' }
    })
    expect(issues).toEqual([])
    expect((tree.Theme as Record<string, unknown>)['brand-subtle-light']).toEqual({ $path: 'Color/crimson/400' })
  })

  it('rejects a wildcard in a value without one in the key', () => {
    const broken: SchemaDefinition = {
      ...definition,
      collections: {
        ...definition.collections,
        Theme: { modes: ['Default'], 'subtle-light': { $ref: 'Color/{*}/100' } }
      }
    }
    const { issues } = construct(broken, { schemes: { crimson: ['#aa0000', '#cc0000'] }, roles: { brand: 'crimson' } })
    expect(issues.some(i => i.includes('a "*" in a value requires a "*" in the key'))).toBe(true)
  })

  it('rejects the removed {@} form with a targeted issue', () => {
    const legacy: SchemaDefinition = {
      ...definition,
      collections: {
        ...definition.collections,
        Theme: { modes: ['Default'], '{@}-subtle-light': { $ref: 'Color/{*}/100' } }
      }
    }
    const { issues } = construct(legacy, { schemes: { crimson: ['#aa0000', '#cc0000'] }, roles: { brand: 'crimson' } })
    expect(issues.some(i => i.includes('"{@}" is no longer supported — a bare * stands for the role name'))).toBe(true)
  })

  it('rejects roles and schemes containing *', () => {
    const { issues } = construct(definition, {
      schemes: { 'a*b': ['#aa0000', '#cc0000'] },
      roles: { 'b*nd': 'a*b' }
    })
    expect(issues.filter(i => i.includes('collides with'))).toHaveLength(2)
  })
})

describe('chakra.schema.json', () => {
  it('splits the wiring roles from the wildcard families', () => {
    const target = schemaTargets.find(t => t.name === 'chakra')!
    // yellow is optional — its deviation overrides are family tokens that
    // skip when the role is unbound
    expect(target.required).toEqual(['error', 'gray', 'info', 'success', 'warning'])
    expect(target.optional).toEqual(['blue', 'cyan', 'green', 'orange', 'pink', 'purple', 'red', 'teal', 'yellow'])
    expect(chakra.roles).toHaveLength(14)
    const theme = chakra.collections.Theme
    expect(Object.keys(theme).filter(k => k !== 'modes').some(k => k.includes('*'))).toBe(true)
  })

  it('constructs the full tree through the registry target', () => {
    const target = schemaTargets.find(t => t.name === 'chakra')!
    const { tree, issues } = target.construct({ schemes: CHAKRA_SCHEMES, roles: CHAKRA_ROLES })
    expect(issues).toEqual([])
    const theme = tree.Theme as Record<string, unknown>
    // every family got all eight sub-token variants
    for (const role of ['gray', 'red', 'blue', 'cyan']) {
      for (const token of ['subtle', 'muted', 'emphasized', 'focus-ring', 'fg', 'border', 'solid', 'contrast']) {
        expect(theme[`${role}-${token}-light`]).toBeDefined()
        expect(theme[`${role}-${token}-dark`]).toBeDefined()
      }
    }
    // every family gets the same uniform step mapping
    expect(theme['gray-solid-light']).toEqual({ $path: 'Color/gray/600' })
    expect(theme['gray-solid-dark']).toEqual({ $path: 'Color/gray/600' })
    expect(theme['yellow-solid-light']).toEqual({ $path: 'Color/yellow/600' })
    expect(theme['yellow-contrast-light']).toEqual({ $path: 'Color/base/white' })
    expect(theme['orange-contrast-dark']).toEqual({ $path: 'Color/base/black' })
    // status roles bind to their schemes
    expect(theme['bg-error-light']).toEqual({ $path: 'Color/red/50' })
    const mode = tree.Mode as Record<string, Record<string, { $path: string }>>
    expect(mode['red-contrast']).toEqual({
      Light: { $path: 'Theme/red-contrast-light' },
      Dark: { $path: 'Theme/red-contrast-dark' }
    })
  })

  it('generates user-added family roles through the wildcard', () => {
    const target = schemaTargets.find(t => t.name === 'chakra')!
    const { tree, issues } = target.construct({
      schemes: { ...CHAKRA_SCHEMES, brand: CHAKRA_SCHEMES.pink },
      roles: { ...CHAKRA_ROLES, brand: 'pink' }
    })
    expect(issues).toEqual([])
    const theme = tree.Theme as Record<string, unknown>
    expect(theme['brand-subtle-light']).toEqual({ $path: 'Color/pink/100' })
    expect(theme['brand-solid-light']).toEqual({ $path: 'Color/pink/600' })
  })
})

describe('radix.schema.json', () => {
  it('declares the two roles with variant palettes and alpha steps', () => {
    const target = schemaTargets.find(t => t.name === 'radix')!
    expect(target.required).toEqual(['accent', 'gray'])
    expect(target.optional).toEqual([])
    const schemes = radix.collections.Color.schemes
    expect(schemes.steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(schemes.alphaSteps).toHaveLength(12)
    expect(schemes.variants).toEqual(['light', 'dark'])
  })

  it('constructs variant palettes with alpha steps and resolves theme refs', () => {
    const target = schemaTargets.find(t => t.name === 'radix')!
    const scales = {
      light: ['#fbfdff', '#f5f9ff', '#e8f2ff', '#dbebff', '#cfe1ff', '#bfd7ff', '#a8c8ff', '#8ab4ff', '#5e8aff', '#3f6fee', '#2f63df', '#1f4fc4'],
      dark: ['#000916', '#001338', '#00215c', '#002a75', '#003391', '#003cb0', '#0047cc', '#0054f0', '#1a68ff', '#3a7fff', '#5c95ff', '#8ab0ff'],
      alphaLight: ['#000c33', '#00123d', '#001d5c', '#00246b', '#002a7a', '#003385', '#003a96', '#0041ab', '#0044cc', '#003fe0', '#1a45e0', '#334dff'],
      alphaDark: ['#0f1c33', '#112240', '#16305c', '#173a75', '#1a4391', '#1a4cb0', '#1553cc', '#0a5cf0', '#2868ff', '#4275ff', '#5e87ff', '#8faaff']
    }
    const { tree, issues } = target.construct({
      schemes: { indigo: { light: [...scales.light, ...scales.alphaLight], dark: [...scales.dark, ...scales.alphaDark] } },
      roles: { accent: 'indigo', gray: 'indigo' }
    })
    expect(issues).toEqual([])
    const color = tree.Color as Record<string, Record<string, string>>
    expect(Object.keys(color).filter(k => !['modes', 'base'].includes(k))).toEqual(['indigo-light', 'indigo-dark'])
    expect(color['indigo-light']['1']).toBe('#fbfdff')
    expect(color['indigo-light']['12']).toBe('#1f4fc4')
    expect(color['indigo-light']['a1']).toBe('#000c33')
    expect(color['indigo-dark']['a12']).toBe('#8faaff')
    const theme = tree.Theme as Record<string, { $path: string }>
    expect(theme['accent-9-light']).toEqual({ $path: 'Color/indigo-light/9' })
    expect(theme['accent-9-dark']).toEqual({ $path: 'Color/indigo-dark/9' })
    expect(theme['bg-dark']).toEqual({ $path: 'Color/indigo-dark/1' })
  })

  it('requires one palette per declared variant', () => {
    const target = schemaTargets.find(t => t.name === 'radix')!
    const { issues } = target.construct({
      schemes: { indigo: Array.from({ length: 24 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`) },
      roles: { accent: 'indigo', gray: 'indigo' }
    })
    expect(issues.some(i => i.includes('must supply one palette per variant'))).toBe(true)
  })
})

describe('earlier targets keep working', () => {
  it('constructs shadcn from flat scheme arrays', () => {
    const { tree, issues } = constructShadcn({
      schemes: { pink: Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`) },
      roles: { primary: 'pink', neutral: 'pink', destructive: 'pink' }
    })
    expect(issues).toEqual([])
    expect((tree.Theme as Record<string, unknown>)['primary-light']).toEqual({ $path: 'Color/pink/600' })
  })
})

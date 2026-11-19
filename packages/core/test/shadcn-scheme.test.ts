import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { construct, definitionRoleSplit } from '../src/construct'
import { schemaTargets } from '../src/targets'

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'shadcn-scheme.schema.json')
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))

const SCHEME_TOKENS = [
  'primary', 'primary-foreground',
  'dimmed', 'dimmed-foreground',
  'muted', 'muted-foreground',
  'elevated', 'elevated-foreground',
  'highlighted', 'highlighted-foreground'
]

const DATA = {
  schemes: {
    green: Array.from({ length: 11 }, (_, i) => `#2244${i.toString(16).padStart(2, '0')}00`),
    slate: Array.from({ length: 11 }, (_, i) => `#3366${i.toString(16).padStart(2, '0')}00`)
  },
  roles: { destructive: 'green', neutral: 'slate', primary: 'green' }
}

describe('shadcn-scheme.schema.json', () => {
  it('defines the six collections in order', () => {
    expect(schema.name).toBe('shadcn-scheme')
    expect(Object.keys(schema.collections)).toEqual(['Color', 'Theme', 'Scheme', 'Mode', 'Layout', 'Typography'])
  })

  it('keeps the non-switching tokens in Theme and moves the scheme tokens out', () => {
    const theme = Object.keys(schema.collections.Theme).filter(k => k !== 'modes')
    // primary and muted + their foregrounds are gone from Theme
    expect(theme.filter(k => k.startsWith('primary') || k.startsWith('muted'))).toEqual([])
    // the non-switching set remains
    for (const token of ['background', 'card', 'popover', 'secondary', 'accent', 'destructive', 'border', 'input', 'ring']) {
      expect(theme).toContain(`${token}-light`)
      expect(theme).toContain(`${token}-dark`)
    }
    // dimmed, elevated, highlighted are new Scheme tokens — not in Theme
    expect(theme.filter(k => k.startsWith('dimmed') || k.startsWith('elevated') || k.startsWith('highlighted'))).toEqual([])
  })

  it('declares the Scheme tokens with * mode keys and no modes metadata', () => {
    const scheme = schema.collections.Scheme
    // no explicit modes — the construct infers them from the data schemes
    expect(scheme.modes).toBeUndefined()
    for (const token of SCHEME_TOKENS) {
      expect(scheme[`${token}-light`]).toBeDefined()
      expect(scheme[`${token}-dark`]).toBeDefined()
    }
    // the varying tokens use the * mode key with the bare-* value
    expect(scheme['primary-light']).toEqual({ '*': { $ref: 'Color/*/600' } })
    expect(scheme['dimmed-dark']).toEqual({ '*': { $ref: 'Color/*/900' } })
    // the non-varying foregrounds are plain values
    expect(scheme['primary-foreground-light']).toEqual({ $ref: 'Color/base/white' })
    expect(scheme['highlighted-foreground-dark']).toEqual({ $ref: 'Color/base/white' })
  })

  it('wires Mode across both layers', () => {
    const mode = schema.collections.Mode
    expect(mode.primary).toEqual({
      Light: { $ref: 'Scheme/primary-light' },
      Dark: { $ref: 'Scheme/primary-dark' }
    })
    expect(mode.background).toEqual({
      Light: { $ref: 'Theme/background-light' },
      Dark: { $ref: 'Theme/background-dark' }
    })
    expect(mode['highlighted-foreground']).toEqual({
      Light: { $ref: 'Scheme/highlighted-foreground-light' },
      Dark: { $ref: 'Scheme/highlighted-foreground-dark' }
    })
  })

  it('requires only the wiring roles', () => {
    const target = schemaTargets.find(t => t.name === 'shadcn-scheme')!
    expect(target.required).toEqual(['destructive', 'neutral', 'primary'])
    expect(target.optional).toEqual([])
  })

  it('constructs the full tree: the Scheme modes are the data schemes', () => {
    const target = schemaTargets.find(t => t.name === 'shadcn-scheme')!
    const { tree, issues } = target.construct(DATA)
    expect(issues).toEqual([])
    const scheme = tree.Scheme as Record<string, any>
    expect(scheme.modes).toEqual(['green', 'slate'])
    expect(scheme['primary-light']).toEqual({
      green: { $path: 'Color/green/600' },
      slate: { $path: 'Color/slate/600' }
    })
    expect(scheme['highlighted-foreground-dark']).toEqual({ $path: 'Color/base/white' })
    expect(scheme['primary-foreground-light']).toEqual({ $path: 'Color/base/white' })
    const mode = tree.Mode as Record<string, Record<string, { $path: string }>>
    expect(mode.primary).toEqual({
      Light: { $path: 'Scheme/primary-light' },
      Dark: { $path: 'Scheme/primary-dark' }
    })
  })

  it('reports missing data schemes for the *-mode collections', () => {
    const target = schemaTargets.find(t => t.name === 'shadcn-scheme')!
    const { issues } = target.construct({ schemes: {}, roles: { destructive: 'green', neutral: 'slate', primary: 'green' } })
    expect(issues.some(i => i.includes('no color schemes provided'))).toBe(true)
  })
})

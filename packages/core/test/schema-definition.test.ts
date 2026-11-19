import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'shadcn.schema.json')
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))

const SHADCN_TOKENS = [
  'background', 'foreground',
  'card', 'card-foreground',
  'popover', 'popover-foreground',
  'primary', 'primary-foreground',
  'secondary', 'secondary-foreground',
  'muted', 'muted-foreground',
  'accent', 'accent-foreground',
  'destructive', 'destructive-foreground',
  'border', 'input', 'ring'
]

describe('shadcn.schema.json', () => {
  it('defines the five contract collections in order', () => {
    expect(schema.name).toBe('shadcn')
    expect(Object.keys(schema.collections)).toEqual(['Color', 'Theme', 'Mode', 'Layout', 'Typography'])
  })

  it('declares the scheme shape (steps) and the base group, but no scheme names', () => {
    const color = schema.collections.Color
    expect(color.modes).toEqual(['Default'])
    expect(color.schemes.steps).toEqual([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950])
    expect(color.base).toEqual({ white: '#ffffff', black: '#000000', transparent: '#ffffff00' })
    // which schemes exist is project data — the definition must not name them
    expect(Object.keys(color).filter(k => !['modes', 'schemes', 'base'].includes(k))).toEqual([])
  })

  it('declares theme variants by name suffix (-light/-dark), single mode', () => {
    const theme = schema.collections.Theme
    expect(theme.modes).toEqual(['Default'])
    const names = Object.keys(theme).filter(k => k !== 'modes')
    expect(names).toHaveLength(SHADCN_TOKENS.length * 2)
    for (const token of SHADCN_TOKENS) {
      expect(names).toContain(`${token}-light`)
      expect(names).toContain(`${token}-dark`)
    }
  })

  it('references only base colors or bound roles in theme variants', () => {
    const theme = schema.collections.Theme
    for (const [name, value] of Object.entries(theme)) {
      if (name === 'modes') continue
      const ref = (value as { $ref: string }).$ref
      const baseMatch = /^Color\/base\/(white|black|transparent)$/.test(ref)
      const roleMatch = /^Color\/\{(primary|neutral|destructive)\}\/(50|100|200|400|500|600|800|900|950)$/.test(ref)
      expect(baseMatch || roleMatch, `${name}: ${ref}`).toBe(true)
    }
  })

  it('binds mode variants to the theme via the Light/Dark axis', () => {
    const mode = schema.collections.Mode
    expect(mode.modes).toEqual(['Light', 'Dark'])
    const tokens = Object.keys(mode).filter(k => k !== 'modes')
    expect(tokens).toEqual(SHADCN_TOKENS)
    for (const token of tokens) {
      const map = mode[token] as Record<string, { $ref: string }>
      expect(map.Light.$ref).toBe(`Theme/${token}-light`)
      expect(map.Dark.$ref).toBe(`Theme/${token}-dark`)
    }
  })

  it('declares layout and typography values', () => {
    const layout = schema.collections.Layout
    expect(layout.modes).toEqual(['Default'])
    expect(Object.keys(layout.spacing)).toHaveLength(30)
    expect(Object.keys(layout.radius)).toEqual(['none', 'sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl', 'full'])
    expect((layout.spacing as Record<string, number>)['0']).toBe(0)
    expect((layout.spacing as Record<string, number>)['4']).toBe(16)
    expect((layout.spacing as Record<string, number>)['96']).toBe(384)
    expect((layout.radius as Record<string, number>).full).toBe(9999)

    const typography = schema.collections.Typography
    expect(typography.font).toContain('Inter')
    expect(Object.keys(typography.text as object)).toEqual(['xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'])
    expect((typography.text as Record<string, Record<string, number>>).base).toEqual({
      'font-size': 16,
      'line-height': 24
    })
    expect(typography['font-weight']).toEqual({ normal: 400, medium: 500, bold: 600 })
  })
})

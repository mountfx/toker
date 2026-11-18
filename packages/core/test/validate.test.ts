import { describe, expect, it } from 'vitest'
import { materializeTree, shadcnSchema, shadcnData, ValidationError } from '../src/index'

const materialize = (schema: unknown = shadcnSchema, data: unknown = shadcnData) =>
  materializeTree(structuredClone(schema), structuredClone(data))

describe('materialization validation', () => {
  it('rejects cyclic references', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.extra = { a: { $path: 'extra.b' }, b: { $path: 'extra.a' } }
    expect(() => materialize(schema)).toThrow(/cyclic reference chain/)
  })

  it('rejects unknown reference paths', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.theme.broken = { light: { $path: 'color.nope.1' }, dark: { $path: 'color.neutral.50' } }
    expect(() => materialize(schema)).toThrow(/does not resolve/)
  })

  it('rejects references to groups', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.theme.broken = { light: { $path: 'color.neutral' }, dark: { $path: 'color.neutral' } }
    expect(() => materialize(schema)).toThrow(/points at a group/)
  })

  it('requires data for every placeholder', () => {
    const data: any = structuredClone(shadcnData)
    delete (data.color.brand as any)['600']
    expect(() => materialize(shadcnSchema, data)).toThrow(/missing data for placeholder "color" at "color.brand.600"/)
  })

  it('rejects non-hex data for color placeholders', () => {
    const data: any = structuredClone(shadcnData)
    data.color.neutral['50'] = 'not-a-color'
    expect(() => materialize(shadcnSchema, data)).toThrow(/must be a hex color/)
  })

  it('uses the last variant-bearing node as the contract layer', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.mode2 = structuredClone(schema.mode)
    const m = materialize(schema)
    expect(m.resolved.meta.contractNode).toBe('mode2')
  })

  it('errors when no contract layer exists', () => {
    const schema = { color: { a: '#ffffff', b: '#000000' } }
    expect(() => materialize(schema, {})).toThrow(/no contract layer found/)
  })

  it('drops nodes with inconsistent variant key sets from contract candidacy', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.mode.other = { $path: 'color.neutral' }
    expect(() => materialize(schema)).toThrow(/no contract layer found/)
  })

  it('rejects inconsistent scheme key sets', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.scheme.primary.light = {
      brand: { $path: 'color.brand.600' },
      ocean: { $path: 'color.ocean.600' },
      extra: { $path: 'color.brand.700' }
    }
    expect(() => materialize(schema)).toThrow(/inconsistent scheme key sets/)
  })

  it('rejects unknown schemes in scheme-maps', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.scheme.primary.light = {
      brand: { $path: 'color.brand.600' },
      ocean: { $path: 'color.ocean.600' },
      extra: { $path: 'color.brand.700' }
    }
    expect(() => materialize(schema)).toThrow(/inconsistent scheme key sets/)
  })

  it('rejects derived tokens with non-length bases', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.radii = { radius: '1rem', weird: { $path: 'color.static.white', offset: '-4px' } }
    expect(() => materialize(schema)).toThrow(/is not a length token/)
  })

  it('rejects invalid token names at the syntax level', () => {
    expect(() => materialize({ 'bad.name': { a: '#ffffff' } }, {})).toThrow(ValidationError)
    expect(() => materialize({ '$meta': { a: '#ffffff' } }, {})).toThrow(ValidationError)
  })

  it('supports inline literals without a data file', () => {
    const schema = {
      color: { brand: { '500': '#8b5cf6' } },
      theme: { accent: { light: { $path: 'color.brand.500' }, dark: { $path: 'color.brand.500' } } },
      ui: { highlight: { light: { $path: 'theme.accent' }, dark: { $path: 'theme.accent' } } }
    }
    const m = materialize(schema, {})
    const ui = (m.resolved.tree.ui as Record<string, any>).highlight
    expect(ui.variants.light.value).toBe('#8b5cf6')
    expect(m.contract.node).toBe('ui')
  })
})

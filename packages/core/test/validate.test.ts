import { describe, expect, it } from 'vitest'
import { materializeTree, shadcnSchema, shadcnData, ValidationError } from '../src/index'

const materialize = (schema: unknown = shadcnSchema, data: unknown = shadcnData) =>
  materializeTree(structuredClone(schema), structuredClone(data))

describe('materialization validation', () => {
  it('rejects cyclic references', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.extra = { a: { $ref: 'extra.b' }, b: { $ref: 'extra.a' } }
    expect(() => materialize(schema)).toThrow(/cyclic reference chain/)
  })

  it('rejects unknown reference paths', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.theme.broken = { light: { $ref: 'color.nope.1' }, dark: { $ref: 'color.neutral.50' } }
    expect(() => materialize(schema)).toThrow(/does not resolve/)
  })

  it('rejects references to groups', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.theme.broken = { light: { $ref: 'color.neutral' }, dark: { $ref: 'color.neutral' } }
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

  it('requires exactly one contract layer', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.mode2 = structuredClone(schema.mode)
    expect(() => materialize(schema)).toThrow(/ambiguous contract layer candidates/)
  })

  it('errors when no contract layer exists', () => {
    const schema = { color: { a: '#ffffff', b: '#000000' } }
    expect(() => materialize(schema, {})).toThrow(/no contract layer found/)
  })

  it('drops nodes with inconsistent variant key sets from contract candidacy', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.mode.other = { $ref: 'color.neutral' }
    expect(() => materialize(schema)).toThrow(/no contract layer found/)
  })

  it('rejects inconsistent scheme key sets', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.scheme.primary.light = {
      brand: { $ref: 'color.brand.600' },
      ocean: { $ref: 'color.ocean.600' },
      extra: { $ref: 'color.brand.700' }
    }
    expect(() => materialize(schema)).toThrow(/inconsistent scheme key sets/)
  })

  it('rejects unknown schemes in scheme-maps', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.scheme.primary.light = {
      brand: { $ref: 'color.brand.600' },
      ocean: { $ref: 'color.ocean.600' },
      extra: { $ref: 'color.brand.700' }
    }
    expect(() => materialize(schema)).toThrow(/inconsistent scheme key sets/)
  })

  it('rejects derived tokens with non-length bases', () => {
    const schema: any = structuredClone(shadcnSchema)
    schema.radii = { radius: '1rem', weird: { $base: 'color.static.white', $offset: '-4px' } }
    expect(() => materialize(schema)).toThrow(/must be a length token/)
  })

  it('rejects invalid token names at the syntax level', () => {
    expect(() => materialize({ 'bad.name': { a: '#ffffff' } }, {})).toThrow(ValidationError)
    expect(() => materialize({ '$meta': { a: '#ffffff' } }, {})).toThrow(ValidationError)
  })

  it('supports inline literals without a data file', () => {
    const schema = {
      color: { brand: { '500': '#8b5cf6' } },
      theme: { accent: { light: { $ref: 'color.brand.500' }, dark: { $ref: 'color.brand.500' } } },
      ui: { highlight: { light: { $ref: 'theme.accent' }, dark: { $ref: 'theme.accent' } } }
    }
    const m = materialize(schema, {})
    const ui = (m.resolved.tree.ui as Record<string, any>).highlight
    expect(ui.variants.light.value).toBe('#8b5cf6')
    expect(m.contract.node).toBe('ui')
  })
})

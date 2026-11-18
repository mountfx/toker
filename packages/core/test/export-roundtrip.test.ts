import { describe, expect, it } from 'vitest'
import { reverseMapFigma, materializeTree, generate, shadcnSchema, shadcnData } from '../src/index'

describe('export roundtrip (reverse mapping)', () => {
  it('reconstructs a schema whose materialization is byte-identical', () => {
    const original = materializeTree(shadcnSchema, shadcnData)
    const { schema, warnings } = reverseMapFigma(original.figma)
    expect(warnings).toEqual([])
    const round = materializeTree(schema, undefined)
    expect(JSON.stringify(round.figma)).toEqual(JSON.stringify(original.figma))
  })

  it('reconstructs per-scheme scheme-maps', () => {
    const original = materializeTree(shadcnSchema, shadcnData)
    const { schema } = reverseMapFigma(original.figma)
    const scheme = schema.scheme as Record<string, any>
    expect(scheme.primary.light).toEqual({
      brand: { $path: 'color.brand.600' },
      ocean: { $path: 'color.ocean.600' }
    })
    expect(scheme.primary.dark).toEqual({
      brand: { $path: 'color.brand.400' },
      ocean: { $path: 'color.ocean.400' }
    })
    expect(scheme.ring.light).toEqual({
      brand: { $path: 'color.brand.500' },
      ocean: { $path: 'color.ocean.500' }
    })
  })

  it('reconstructs non-switching scheme tokens via inheritance refs', () => {
    const original = materializeTree(shadcnSchema, shadcnData)
    const { schema } = reverseMapFigma(original.figma)
    const scheme = schema.scheme as Record<string, any>
    expect(scheme.background.light).toEqual({ $path: 'theme.surface' })
    expect(scheme['primary-foreground'].dark).toEqual({ $path: 'color.static.white' })
  })

  it('reconstructs the contract layer as bare refs', () => {
    const original = materializeTree(shadcnSchema, shadcnData)
    const { schema } = reverseMapFigma(original.figma)
    const mode = schema.mode as Record<string, any>
    expect(mode.primary).toEqual({
      light: { $path: 'scheme.primary' },
      dark: { $path: 'scheme.primary' }
    })
    expect(mode.background).toEqual({
      light: { $path: 'scheme.background' },
      dark: { $path: 'scheme.background' }
    })
  })

  it('inlines color literals at the Color level', () => {
    const original = materializeTree(shadcnSchema, shadcnData)
    const { schema } = reverseMapFigma(original.figma)
    const color = schema.color as Record<string, any>
    expect((color.neutral as any)['50']).toBe('#fafafa')
    expect((color.static as any).white).toBe('#ffffff')
  })

  it('generates equivalent css from the roundtripped schema', () => {
    const original = generate(shadcnSchema, { data: shadcnData })
    const originalMaterial = materializeTree(shadcnSchema, shadcnData)
    const { schema } = reverseMapFigma(originalMaterial.figma)
    const round = generate(schema)
    expect(round.css).toContain('--primary: oklch(0.541 0.2466 293.01);')
    expect(round.css).toContain('--color-primary: var(--primary);')
    expect(round.css).toContain('--radius-sm: 12px;')
    void original
  })
})

describe('generic fallback export (non-canonical files)', () => {
  it('maps arbitrary collections to a token tree', () => {
    const figma = {
      collections: [
        { name: 'Brand Colors', modes: ['Default'], hiddenFromPublishing: false, variables: [
          { name: '500', type: 'COLOR', values: { Default: '#8b5cf6' } },
          { name: '600', type: 'COLOR', values: { Default: '#7c3aed' } }
        ] },
        { name: 'Semantic', modes: ['Default'], hiddenFromPublishing: false, variables: [
          { name: 'action', type: 'COLOR', values: { Default: { $alias: 'Brand Colors/600' } } },
          { name: 'focus', type: 'COLOR', values: { Default: { $alias: 'Brand Colors/500' } } }
        ] },
        { name: 'Radius', modes: ['Default'], hiddenFromPublishing: false, variables: [
          { name: 'lg', type: 'FLOAT', values: { Default: 16 } }
        ] },
        { name: 'Surface', modes: ['Light', 'Dark'], hiddenFromPublishing: false, variables: [
          { name: 'bg', type: 'COLOR', values: { Light: '#ffffff', Dark: '#0a0a0a' } }
        ] }
      ]
    }
    const { schema, warnings } = reverseMapFigma(figma)
    expect(warnings).toEqual([])
    const semantic = schema.semantic as Record<string, any>
    expect(semantic.action).toEqual({ $path: 'brandColors.600' })
    const round = materializeTree(schema, undefined)
    const action = (round.resolved.tree.semantic as any).action
    expect(action.value.value).toBe('#7c3aed')
  })

  it('reports an empty file explicitly', () => {
    const { schema, warnings } = reverseMapFigma({ collections: [] })
    expect(schema).toEqual({})
    expect(warnings[0]).toContain('this file has no local variable collections')
  })
})

describe('zod error surfacing in the plugin export', () => {
  it('returns zod issues instead of throwing for unnameable tokens', () => {
    const figma = {
      collections: [
        { name: 'Color', modes: ['Default'], hiddenFromPublishing: false, variables: [
          { name: 'size.text', type: 'COLOR', values: { Default: '#ffffff' } }
        ] },
        { name: 'Theme', modes: ['Default'], hiddenFromPublishing: false, variables: [] },
        { name: 'Scheme', modes: ['Default'], hiddenFromPublishing: false, variables: [] },
        { name: 'Mode', modes: ['Light', 'Dark'], hiddenFromPublishing: false, variables: [] }
      ]
    }
    const { schema, zodIssues, warnings } = reverseMapFigma(figma)
    expect(schema).toBeDefined()
    expect(zodIssues.length).toBeGreaterThan(0)
    expect(zodIssues[0]).toContain('token names must be alphanumeric')
    expect(warnings).toEqual([])
  })

  it('reports files without local collections explicitly', () => {
    const { schema, warnings } = reverseMapFigma({ collections: [] })
    expect(schema).toEqual({})
    expect(warnings[0]).toContain('no local variable collections')
  })

  it('lax state validation reports malformed extraction without rejecting the file', () => {
    const figma = { collections: [{ name: '', modes: [], hiddenFromPublishing: false, variables: [] }] }
    const { schema, warnings } = reverseMapFigma(figma)
    expect(warnings.some(w => w.startsWith('extracted state'))).toBe(true)
    expect(schema).toEqual({})
  })
})

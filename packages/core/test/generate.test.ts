import { describe, expect, it } from 'vitest'
import { generate, shadcnSchema, shadcnData } from '../src/index'

const result = generate(shadcnSchema, { data: shadcnData })

describe('generate (shadcn fixture)', () => {
  it('discovers meta from the tree structure', () => {
    expect(result.resolved.meta).toEqual({
      variants: ['light', 'dark'],
      schemes: ['brand', 'ocean'],
      defaultScheme: 'brand',
      contractNode: 'mode'
    })
  })

  it('produces snapshot outputs', () => {
    expect(result.css).toMatchSnapshot('css')
    expect(result.figma).toMatchSnapshot('figma')
    expect(result.tokens).toMatchSnapshot('tokens')
    expect(result.agentsMd).toMatchSnapshot('agents')
    expect(result.resolved).toMatchSnapshot('resolved')
  })

  it('materializes placeholders from the mirrored data', () => {
    const natural50 = (result.resolved.tree.color as Record<string, any>).natural['50']
    expect(natural50.value.value).toBe('#fafafa')
    expect(natural50.value.kind).toBe('COLOR')
  })

  it('resolves variant inheritance through the chain', () => {
    const primary = (result.resolved.tree.mode as Record<string, any>).primary
    expect(primary.variants.light.chain).toEqual([
      'mode.primary.light',
      'scheme.primary.light',
      'color.schemes.brand.600'
    ])
    expect(primary.variants.dark.value).toBe('#a78bfa')
  })

  it('compiles wildcard scheme switching into per-scheme Figma values', () => {
    const scheme = result.figma.collections.find(c => c.name === 'Scheme')!
    expect(scheme.modes).toEqual(['Brand', 'Ocean'])
    const primary = scheme.variables.find(v => v.name === 'primary-light')!
    expect(primary.values).toEqual({
      Brand: { $ref: 'color.schemes.brand.600' },
      Ocean: { $ref: 'color.schemes.ocean.600' }
    })
  })

  it('derives the Mode collection from bare refs', () => {
    const mode = result.figma.collections.find(c => c.name === 'Mode')!
    expect(mode.modes).toEqual(['Light', 'Dark'])
    expect(mode.hiddenFromPublishing).toBe(false)
    expect(mode.variables.find(v => v.name === 'primary')!.values).toEqual({
      Light: { $ref: 'scheme.primary.light' },
      Dark: { $ref: 'scheme.primary.dark' }
    })
    expect(mode.variables.find(v => v.name === 'background')!.values).toEqual({
      Light: { $ref: 'scheme.background.light' },
      Dark: { $ref: 'scheme.background.dark' }
    })
  })

  it('flattens theme tokens with variant suffixes', () => {
    const theme = result.figma.collections.find(c => c.name === 'Theme')!
    expect(theme.variables.find(v => v.name === 'surface-light')!.values).toEqual({
      Default: { $ref: 'color.natural.50' }
    })
  })

  it('infers publishing visibility', () => {
    const hidden = result.figma.collections.filter(c => c.hiddenFromPublishing).map(c => c.name)
    const published = result.figma.collections.filter(c => !c.hiddenFromPublishing).map(c => c.name)
    expect(hidden).toEqual(['Color', 'Theme', 'Scheme'])
    expect(published).toEqual(['Mode', 'Radii', 'Typography', 'Layout'])
  })

  it('computes derived radii for Figma and calc for CSS', () => {
    const radii = result.figma.collections.find(c => c.name === 'Radii')!
    expect(radii.variables.find(v => v.name === 'radius')!.values.Default).toBe(16)
    expect(radii.variables.find(v => v.name === 'radius-sm')!.values.Default).toBe(12)
    expect(radii.variables.find(v => v.name === 'radius-xl')!.values.Default).toBe(20)
    expect(result.css).toContain('--radius-sm: calc(var(--radius) - 4px);')
    expect(result.css).toContain('--radius: 1rem;')
  })

  it('emits shadcn-style Tailwind v4 css', () => {
    expect(result.css).toContain('--color-primary: var(--primary);')
    expect(result.css).toContain('--primary: oklch(0.541 0.2466 293.01);')
    expect(result.css).toContain('--color-dimmed: var(--dimmed);')
    expect(result.css).toMatch(/\.dark \{/)
  })

  it('exposes contract tokens with schema descriptions', () => {
    expect(result.tokens.tokens.primary.description).toBe('Primary action color')
    expect(result.tokens.tokens['muted-foreground'].description).toBe('Muted text color')
    expect(result.agentsMd).toContain('`primary` | Primary action color')
    expect(result.agentsMd).toContain('`dimmed` | De-emphasized surface below muted')
  })
})

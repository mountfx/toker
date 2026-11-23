import { describe, expect, it } from 'vitest'
import { exportResolverDoc, parseDescription, serializeDescription } from '../src/export'
import type { FigmaCollection, FigmaOutput, FigmaVariable } from '../src/figma-types'

const colorVar = (name: string, values: FigmaVariable['values'], description?: string): FigmaVariable => ({
  name,
  type: 'COLOR',
  values,
  ...(description !== undefined ? { description } : {})
})

describe('exportResolverDoc', () => {
  it('single-mode collections become sets; aliases become {dot.path} strings', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Color',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('bg', { Default: '#ffffff' }),
          colorVar('fg', { Default: { $alias: 'Color/bg' } })
        ]
      }]
    }
    const { document, warnings, stats } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    expect(stats).toEqual({ aliases: 1, composed: 0, literals: 1 })
    // a set with inline tokens
    expect(Object.keys(document.sets ?? {})).toEqual(['Color'])
    expect(document.resolutionOrder).toEqual([{ $ref: '#/sets/Color' }])
    const tokens = document.sets!.Color.sources[0] as Record<string, any>
    expect(tokens.bg).toEqual({
      $type: 'color',
      $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' }
    })
    expect(tokens.fg).toEqual({ $type: 'color', $value: '{Color.bg}' })
  })

  it('multi-mode collections become modifiers keyed by mode names', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Theme',
        modes: ['Light', 'Dark'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('bg', { Light: '#ffffff', Dark: '#0b0b0b' })
        ]
      }]
    }
    const { document } = exportResolverDoc(output)
    expect(Object.keys(document.modifiers ?? {})).toEqual(['Theme'])
    expect(Object.keys(document.modifiers!.Theme.contexts)).toEqual(['Light', 'Dark'])
    const light = document.modifiers!.Theme.contexts.Light[0] as Record<string, any>
    const dark = document.modifiers!.Theme.contexts.Dark[0] as Record<string, any>
    expect(light.bg.$value).toMatchObject({ hex: '#ffffff' })
    expect(dark.bg.$value).toMatchObject({ hex: '#0b0b0b' })
    expect(document.resolutionOrder).toEqual([
      { $ref: '#/modifiers/Theme' }
    ])
  })

  it('composed colors are DTCG property-level references (§7.3); aliased opacities stay references', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Color',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('base', { Default: '#0b57d0' }),
          colorVar('faded', { Default: { color: { $alias: 'Color/base' }, opacity: 50 } }),
          colorVar('wash', { Default: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Opacity/half' } } })
        ]
      }]
    }
    const { document, warnings, stats } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    expect(stats.composed).toBe(2)
    const tokens = document.sets!.Color.sources[0] as Record<string, any>
    expect(tokens.faded.$value).toEqual({
      colorSpace: 'srgb',
      components: { $ref: '#/Color/base/$value/components' },
      alpha: 0.5
    })
    expect(tokens.wash.$value).toEqual({
      colorSpace: 'srgb',
      components: { $ref: '#/Color/base/$value/components' },
      alpha: { $ref: '#/Opacity/half/$value' }
    })
  })

  it('bakes literal colors with aliased opacity into the alpha field', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Color',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('tint', { Default: { color: '#ff0000', opacity: { $alias: 'Color/half' } } }),
          { name: 'half', type: 'FLOAT', values: { Default: 50 } } as FigmaVariable
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Color.sources[0] as Record<string, any>
    expect(tokens.tint.$value).toMatchObject({
      colorSpace: 'srgb',
      components: [1, 0, 0],
      alpha: 0.5
    })
  })

  it('accepts component-native literal colors (no hex round-trip)', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Color',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('native', { Default: { colorSpace: 'srgb', components: [0.2, 0.4, 0.6] } }),
          colorVar('washed', { Default: { color: { colorSpace: 'srgb', components: [1, 0, 0] }, opacity: { $alias: 'Color/half' } } }),
          { name: 'half', type: 'FLOAT', values: { Default: 50 } } as FigmaVariable
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Color.sources[0] as Record<string, any>
    expect(tokens.native.$value).toEqual({ colorSpace: 'srgb', components: [0.2, 0.4, 0.6] })
    expect(tokens.washed.$value).toMatchObject({ components: [1, 0, 0], alpha: 0.5 })
  })

  it('round-trips descriptions through the token-schema: prefix', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Layout',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('radius', { Default: 10 }, undefined),
          { name: 'radius-sm', type: 'FLOAT', values: { Default: 6 }, description: serializeDescription({ formula: '{Layout.radius} * 0.6' }, 'small radius') } as FigmaVariable
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Layout.sources[0] as Record<string, any>
    // the human description survives; provenance rides the same description
    expect(tokens['radius-sm'].$description).toBe(serializeDescription({ formula: '{Layout.radius} * 0.6' }, 'small radius'))
    const parsed = parseDescription(tokens['radius-sm'].$description)
    expect(parsed.provenance.formula).toBe('{Layout.radius} * 0.6')
    expect(parsed.description).toBe('small radius')
  })

  it('warns on figma names that cannot round-trip', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Color',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [colorVar('a.b', { Default: '#ffffff' })]
      }]
    }
    const { warnings } = exportResolverDoc(output)
    expect(warnings.some(w => w.includes('cannot round-trip'))).toBe(true)
  })

  it('skips $-prefixed collections (metadata never becomes tokens)', () => {
    const output: FigmaOutput = {
      collections: [
        { name: '$meta', modes: ['Default'], hiddenFromPublishing: false, variables: [colorVar('x', { Default: 1 })] },
        { name: 'Color', modes: ['Default'], hiddenFromPublishing: false, variables: [colorVar('bg', { Default: '#ffffff' })] }
      ]
    }
    const { document } = exportResolverDoc(output)
    expect(Object.keys(document.sets ?? {})).toEqual(['Color'])
  })
})

describe('description codec', () => {
  it('parses provenance and preserves human text', () => {
    const { provenance, description } = parseDescription('token-schema: {"formula":"a * 2"}\nuser note')
    expect(provenance).toEqual({ formula: 'a * 2' })
    expect(description).toBe('user note')
    expect(parseDescription('just a note')).toEqual({ provenance: {}, description: 'just a note' })
    expect(parseDescription(undefined)).toEqual({ provenance: {}, description: undefined })
    // malformed provenance degrades to a plain description
    expect(parseDescription('token-schema: not-json').description).toBe('token-schema: not-json')
  })

  it('serializes provenance with and without human text', () => {
    expect(serializeDescription({ formula: 'a' }, 'note')).toBe('token-schema: {"formula":"a"}\nnote')
    expect(serializeDescription({ formula: 'a' })).toBe('token-schema: {"formula":"a"}')
  })
})

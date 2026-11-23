import { describe, expect, it } from 'vitest'
import { exportTokenTree, parseDescription, serializeDescription } from '../src/export'
import { EXT_KEY } from '@token-schema/core'
import type { FigmaCollection, FigmaOutput, FigmaVariable } from '../src/figma-types'

const colorVar = (name: string, values: FigmaVariable['values'], description?: string): FigmaVariable => ({
  name,
  type: 'COLOR',
  values,
  ...(description !== undefined ? { description } : {})
})

describe('exportTokenTree', () => {
  it('maps aliases to {dot.path} strings and literals to DTCG colors', () => {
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
    const { tree, warnings, stats } = exportTokenTree(output)
    expect(warnings).toEqual([])
    expect(stats).toEqual({ aliases: 1, composed: 0, literals: 1 })
    const color = tree.Color as any
    expect(color.$extensions[EXT_KEY].modes).toEqual(['Default'])
    expect(color.bg).toEqual({
      $type: 'color',
      $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' }
    })
    expect(color.fg).toEqual({ $type: 'color', $value: '{Color.bg}' })
  })

  it('maps composed colors to alpha overrides; aliased opacities stay references', () => {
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
    const { tree, warnings, stats } = exportTokenTree(output)
    expect(warnings).toEqual([])
    expect(stats.composed).toBe(2)
    const color = tree.Color as any
    // composed colors are DTCG property-level references (§7.3): the alias
    // points into the target's components, alpha rides on the value
    expect(color.faded.$value).toEqual({
      colorSpace: 'srgb',
      components: { $ref: '#/Color/base/$value/components' },
      alpha: 0.5
    })
    expect(color.wash.$value).toEqual({
      colorSpace: 'srgb',
      components: { $ref: '#/Color/base/$value/components' },
      alpha: { $ref: '#/Opacity/half/$value' }
    })
    expect(color.faded.$extensions).toBeUndefined()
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
    const { tree, warnings } = exportTokenTree(output)
    expect(warnings).toEqual([])
    expect((tree.Color as any).tint.$value).toMatchObject({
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
    const { tree, warnings } = exportTokenTree(output)
    expect(warnings).toEqual([])
    const color = tree.Color as any
    expect(color.native.$value).toEqual({ colorSpace: 'srgb', components: [0.2, 0.4, 0.6] })
    expect(color.washed.$value).toMatchObject({ components: [1, 0, 0], alpha: 0.5 })
  })

  it('collapses identical per-mode values; differing values become mode maps', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Theme',
        modes: ['Light', 'Dark'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('bg', { Light: '#ffffff', Dark: '#0b0b0b' }),
          colorVar('ring', { Light: '#0b57d0', Dark: '#0b57d0' })
        ]
      }]
    }
    const { tree } = exportTokenTree(output)
    const theme = tree.Theme as any
    expect(theme.$extensions[EXT_KEY].modes).toEqual(['Light', 'Dark'])
    expect(theme.bg.$extensions[EXT_KEY].modeMap).toBe(true)
    expect(theme.bg.Light.$value).toMatchObject({ hex: '#ffffff' })
    expect(theme.bg.Dark.$value).toMatchObject({ hex: '#0b0b0b' })
    // identical per-mode values collapse
    expect(theme.ring.$extensions).toBeUndefined()
    expect(theme.ring.$value).toMatchObject({ hex: '#0b57d0' })
  })

  it('round-trips provenance and descriptions through the token-schema: prefix', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Layout',
        modes: ['Default'],
        hiddenFromPublishing: false,
        description: serializeDescription({ axes: { theme: { encoding: 'mode', values: ['light', 'dark'] } } }),
        variables: [
          colorVar('radius', { Default: 10 }, undefined),
          { name: 'radius-sm', type: 'FLOAT', values: { Default: 6 }, description: serializeDescription({ formula: '{Layout.radius} * 0.6' }, 'small radius') } as FigmaVariable
        ]
      }]
    }
    const { tree, warnings } = exportTokenTree(output)
    expect(warnings).toEqual([])
    const layout = tree.Layout as any
    // collection metadata merges into the extensions
    expect(layout.$extensions[EXT_KEY].axes).toEqual({ theme: { encoding: 'mode', values: ['light', 'dark'] } })
    expect(layout.$extensions[EXT_KEY].modes).toEqual(['Default'])
    expect(layout.$description).toBeUndefined()
    const radiusSm = layout['radius-sm']
    expect(radiusSm.$extensions[EXT_KEY].formula).toBe('{Layout.radius} * 0.6')
    expect(radiusSm.$description).toBe('small radius')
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
    const { warnings } = exportTokenTree(output)
    expect(warnings.some(w => w.includes('cannot round-trip'))).toBe(true)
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

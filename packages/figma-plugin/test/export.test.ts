import { describe, expect, it } from 'vitest'
import { exportResolverDoc } from '../src/export'
import { outputTargets } from '@toker/core'
import { parseDescription, serializeDescription } from '../src/descriptions'
import type { FigmaCollection, FigmaOutput, FigmaVariable } from '../src/figma-types'

const renderSwift = (document: unknown): string =>
  outputTargets.find(t => t.name === 'swiftui')!.render(document as never).files[0]!.content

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
    // the document's flat path is the variable name — figma's collection
    // qualifier is not part of it (it re-attaches on import)
    expect(tokens.fg).toEqual({ $type: 'color', $value: '{bg}' })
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
      components: { $ref: '#/base/$value/components' },
      alpha: 0.5
    })
    expect(tokens.wash.$value).toEqual({
      colorSpace: 'srgb',
      components: { $ref: '#/base/$value/components' },
      alpha: { $ref: '#/half/$value' }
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

  it('round-trips descriptions through the toker: prefix', () => {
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

  it('synthesizes $root when a variable name is the parent of other variables (format §6.2)', () => {
    const px = (name: string, value: number): FigmaVariable => ({
      name, type: 'FLOAT', values: { Default: value }, description: 'toker: {"unit":"px"}'
    })
    const output: FigmaOutput = {
      collections: [{
        name: 'Layout',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          px('radius', 10),
          px('radius/none', 0),
          px('radius/sm', 6)
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    // the base variable becomes the group's $root token; the steps nest beside it
    const tokens = document.sets!.Layout.sources[0] as Record<string, any>
    expect(tokens.radius.$root).toEqual({
      $type: 'dimension', $value: { value: 10, unit: 'px' },
      $description: 'toker: {"unit":"px"}'
    })
    expect(tokens.radius.none).toEqual({
      $type: 'dimension', $value: { value: 0, unit: 'px' },
      $description: 'toker: {"unit":"px"}'
    })
    expect(tokens.radius.sm).toEqual({
      $type: 'dimension', $value: { value: 6, unit: 'px' },
      $description: 'toker: {"unit":"px"}'
    })
  })

  it('synthesizes $root regardless of variable order (group first, base later)', () => {
    const px = (name: string, value: number): FigmaVariable => ({
      name, type: 'FLOAT', values: { Default: value }, description: 'toker: {"unit":"px"}'
    })
    const output: FigmaOutput = {
      collections: [{
        name: 'Layout',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          px('radius/none', 0),
          px('radius', 10),
          px('button', 10)
        ]
      }]
    }
    // `button` aliases the group path — it must re-target the $root form
    output.collections[0].variables[2].values.Default = { $alias: 'Layout/radius' }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Layout.sources[0] as Record<string, any>
    expect(tokens.radius.$root).toEqual({
      $type: 'dimension', $value: { value: 10, unit: 'px' },
      $description: 'toker: {"unit":"px"}'
    })
    expect(tokens.radius.none).toEqual({
      $type: 'dimension', $value: { value: 0, unit: 'px' },
      $description: 'toker: {"unit":"px"}'
    })
    // an alias pointing at the group path re-targets the $root form
    expect(tokens.button.$value).toBe('{radius.$root}')
  })

  it('warns on figma STRING/BOOLEAN variables — no DTCG equivalent, the export is knowingly non-conformant', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Meta',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          { name: 'label', type: 'STRING', values: { Default: 'hello' } } as FigmaVariable,
          { name: 'flag', type: 'BOOLEAN', values: { Default: true } } as FigmaVariable
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings.filter(w => w.includes('not a DTCG format type'))).toHaveLength(2)
    const tokens = document.sets!.Meta.sources[0] as Record<string, any>
    expect(tokens.label.$type).toBe('string')
    expect(tokens.flag.$type).toBe('boolean')
  })

  it('warns when a baked opacity alias has per-mode values (first mode wins)', () => {
    const output: FigmaOutput = {
      collections: [
        {
          name: 'Color',
          modes: ['Default'],
          hiddenFromPublishing: false,
          variables: [colorVar('tint', { Default: { color: '#ff0000', opacity: { $alias: 'Opacity/level' } } })]
        },
        {
          name: 'Opacity',
          modes: ['Light', 'Dark'],
          hiddenFromPublishing: false,
          variables: [{ name: 'level', type: 'FLOAT', values: { Light: 50, Dark: 80 } } as FigmaVariable]
        }
      ]
    }
    const { warnings } = exportResolverDoc(output)
    expect(warnings.some(w => w.includes('per-mode values — the first mode\'s value is baked'))).toBe(true)
  })

  it('strips the collection qualifier even when it differs from the token path root', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Palette',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          colorVar('Color/base/white', { Default: '#ffffff' }),
          colorVar('fg', { Default: { $alias: 'Palette/Color/base/white' } })
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Palette.sources[0] as Record<string, any>
    expect(tokens.fg.$value).toBe('{Color.base.white}')
  })

  it('warns when a stripped flat path is ambiguous across collections', () => {
    const output: FigmaOutput = {
      collections: [
        {
          name: 'BrandA',
          modes: ['Default'],
          hiddenFromPublishing: false,
          variables: [colorVar('accent', { Default: '#ff0000' })]
        },
        {
          name: 'BrandB',
          modes: ['Default'],
          hiddenFromPublishing: false,
          variables: [colorVar('accent', { Default: '#00ff00' })]
        },
        {
          name: 'Theme',
          modes: ['Default'],
          hiddenFromPublishing: false,
          variables: [colorVar('cta', { Default: { $alias: 'BrandB/accent' } })]
        }
      ]
    }
    const { warnings } = exportResolverDoc(output)
    expect(warnings.some(w => w.includes('flat path "accent" exists in 2 collections'))).toBe(true)
  })

  it('restores dimension units from the toker: provenance — rem re-divides by PX_PER_REM', () => {
    const output: FigmaOutput = {
      collections: [{
        name: 'Layout',
        modes: ['Default'],
        hiddenFromPublishing: false,
        variables: [
          { name: 'radius', type: 'FLOAT', values: { Default: 10 }, description: 'toker: {"unit":"rem"}' } as FigmaVariable,
          { name: 'border', type: 'FLOAT', values: { Default: 1 }, description: 'toker: {"unit":"px"}' } as FigmaVariable,
          { name: 'count', type: 'FLOAT', values: { Default: 4 } } as FigmaVariable
        ]
      }]
    }
    const { document, warnings } = exportResolverDoc(output)
    expect(warnings).toEqual([])
    const tokens = document.sets!.Layout.sources[0] as Record<string, any>
    expect(tokens.radius.$type).toBe('dimension')
    expect(tokens.radius.$value).toEqual({ value: 0.625, unit: 'rem' })
    expect(tokens.border.$value).toEqual({ value: 1, unit: 'px' })
    // no provenance — a plain number stays a number
    expect(tokens.count.$type).toBe('number')
    expect(tokens.count.$value).toBe(4)
  })
})

describe('description codec', () => {
  it('parses provenance and preserves human text', () => {
    const { provenance, description } = parseDescription('toker: {"formula":"a * 2"}\nuser note')
    expect(provenance).toEqual({ formula: 'a * 2' })
    expect(description).toBe('user note')
    expect(parseDescription('just a note')).toEqual({ provenance: {}, description: 'just a note' })
    expect(parseDescription(undefined)).toEqual({ provenance: {}, description: undefined })
    // malformed provenance degrades to a plain description
    expect(parseDescription('toker: not-json').description).toBe('toker: not-json')
  })

  it('serializes provenance with and without human text', () => {
    expect(serializeDescription({ formula: 'a' }, 'note')).toBe('toker: {"formula":"a"}\nnote')
    expect(serializeDescription({ formula: 'a' })).toBe('toker: {"formula":"a"}')
  })
})

describe('the export tool owns its scales mapping', () => {
  const px = (name: string, value: number): FigmaVariable => ({
    name, type: 'FLOAT', values: { Default: value }, description: 'toker: {"unit":"px"}'
  })
  const output: FigmaOutput = {
    collections: [{
      name: 'Layout',
      modes: ['Default'],
      hiddenFromPublishing: false,
      variables: [px('spacing', 4), px('spacing/2', 8), px('spacing/3', 12)]
    }]
  }

  it('the UI-authored scales ride the export into $extensions and drive the idiom', () => {
    const { document } = exportResolverDoc(output, { scales: { 'Layout.spacing': 'spacing' } })
    const scales = (document.$extensions as Record<string, Record<string, unknown>>)?.['dev.toker']?.scales
    expect(scales).toEqual({ 'Layout.spacing': 'spacing' })
    const swift = renderSwift(document)
    expect(swift).toContain('static let spacing = 4.0')
    expect(swift).toContain('static let spacing2 = Tokens.spacing * 2')
  })

  it('no mapping — the export is 1:1: structure yes, idiom no', () => {
    const { document } = exportResolverDoc(output)
    expect(document.$extensions).toBeUndefined()
    const swift = renderSwift(document)
    expect(swift).toContain('static let spacing = 4.0')
    expect(swift).toContain('static let spacing2 = 8.0')
  })
})

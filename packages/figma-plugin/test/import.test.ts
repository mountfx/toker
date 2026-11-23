import { describe, expect, it } from 'vitest'
import { planImport } from '../src/import'
import { serializeDescription } from '../src/export'
import type { ResolverDocument } from '@token-schema/core'

const WHITE = { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' }
const DARK = { colorSpace: 'srgb', components: [0.0431, 0.0431, 0.0431], hex: '#0b0b0b' }

const DOC: ResolverDocument = {
  version: '2025.10',
  sets: {
    Color: {
      sources: [{
        bg: { $type: 'color', $value: WHITE },
        fg: { $type: 'color', $value: '{Color.bg}' },
        faded: {
          $type: 'color',
          $value: { colorSpace: 'srgb', components: { $ref: '#/Color/bg/$value/components' }, alpha: 0.5 }
        },
        wash: {
          $type: 'color',
          $value: {
            colorSpace: 'srgb',
            components: { $ref: '#/Color/bg/$value/components' },
            alpha: { $ref: '#/Opacity/half/$value' }
          }
        }
      }]
    },
    Opacity: { sources: [{ half: { $type: 'number', $value: 50 } }] },
    Typography: {
      sources: [{
        font: { $type: 'fontFamily', $value: 'Inter, sans-serif' },
        sizes: { sm: { $type: 'dimension', $value: { value: 14, unit: 'px' } } },
        enabled: { $type: 'boolean', $value: true }
      }]
    }
  },
  modifiers: {
    theme: {
      contexts: {
        light: [{ bg: { $type: 'color', $value: WHITE } }],
        dark: [{ bg: { $type: 'color', $value: DARK } }]
      }
    }
  },
  resolutionOrder: [
    { $ref: '#/sets/Color' },
    { $ref: '#/sets/Opacity' },
    { $ref: '#/sets/Typography' },
    { $ref: '#/modifiers/theme' }
  ]
}

describe('planImport', () => {
  it('sets become Default-mode collections; modifiers carry their contexts as modes', () => {
    const plan = planImport(DOC)
    const color = plan.collections.find(c => c.name === 'Color')!
    expect(color.modes).toEqual(['Default'])
    const theme = plan.collections.find(c => c.name === 'theme')!
    expect(theme.modes).toEqual(['light', 'dark'])
  })

  it('converts values: aliases to figma paths, composed colors to alias+alpha, dimensions to numbers', () => {
    const plan = planImport(DOC)
    const color = plan.collections.find(c => c.name === 'Color')!
    const bg = color.variables.find(v => v.name === 'bg')!
    expect(bg.type).toBe('COLOR')
    expect(bg.values.Default).toEqual({ kind: 'literal', value: WHITE })
    const fg = color.variables.find(v => v.name === 'fg')!
    expect(fg.values.Default).toEqual({ kind: 'alias', path: 'Color/bg' })
    const faded = color.variables.find(v => v.name === 'faded')!
    expect(faded.values.Default).toEqual({ kind: 'alias', path: 'Color/bg', alpha: 0.5 })
    const wash = color.variables.find(v => v.name === 'wash')!
    expect(wash.values.Default).toEqual({ kind: 'alias', path: 'Color/bg', alpha: 'Opacity/half' })
    const half = plan.collections.find(c => c.name === 'Opacity')!.variables.find(v => v.name === 'half')!
    expect(half.type).toBe('FLOAT')
    expect(half.values.Default).toEqual({ kind: 'literal', value: 50 })
    const sm = plan.collections.find(c => c.name === 'Typography')!.variables.find(v => v.name === 'sizes/sm')!
    expect(sm.type).toBe('FLOAT')
    expect(sm.values.Default).toEqual({ kind: 'literal', value: 14 })
    const font = plan.collections.find(c => c.name === 'Typography')!.variables.find(v => v.name === 'font')!
    expect(font.type).toBe('STRING')
    expect(font.values.Default).toEqual({ kind: 'literal', value: 'Inter, sans-serif' })
    const enabled = plan.collections.find(c => c.name === 'Typography')!.variables.find(v => v.name === 'enabled')!
    expect(enabled.type).toBe('BOOLEAN')
    // per-context variables carry one value per context mode
    const theme = plan.collections.find(c => c.name === 'theme')!
    const themeBg = theme.variables.find(v => v.name === 'bg')!
    expect(themeBg.values.light).toEqual({ kind: 'literal', value: WHITE })
    expect(themeBg.values.dark).toEqual({ kind: 'literal', value: DARK })
  })

  it('surfaces descriptions for the description fields; warns on set descriptions', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        Layout: {
          description: 'layout tokens',
          sources: [{
            'radius-sm': {
              $type: 'dimension',
              $value: { value: 6, unit: 'px' },
              $description: serializeDescription({ formula: '{radius} * 0.6' }, 'small radius')
            }
          }]
        }
      },
      resolutionOrder: [{ $ref: '#/sets/Layout' }]
    }
    const plan = planImport(doc)
    const layout = plan.collections.find(c => c.name === 'Layout')!
    // collections cannot carry descriptions (no VariableCollection.description
    // in the plugin API) — the set's description is dropped with a warning;
    // variables keep theirs
    expect(layout.description).toBeUndefined()
    expect(plan.warnings.some(w => w.includes('collection descriptions are not supported'))).toBe(true)
    const radiusSm = layout.variables.find(v => v.name === 'radius-sm')!
    expect(radiusSm.description).toBe(serializeDescription({ formula: '{radius} * 0.6' }, 'small radius'))
  })

  it('sorts collections naturally', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        B: { sources: [{ x: { $type: 'number', $value: 1 } }] },
        A2: { sources: [{ x: { $type: 'number', $value: 1 } }] },
        A10: { sources: [{ x: { $type: 'number', $value: 1 } }] }
      },
      resolutionOrder: [{ $ref: '#/sets/B' }, { $ref: '#/sets/A2' }, { $ref: '#/sets/A10' }]
    }
    const plan = planImport(doc)
    expect(plan.collections.map(c => c.name)).toEqual(['A2', 'A10', 'B'])
  })

  it('warns on empty modifiers and unsupported value types', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { S: { sources: [{ grad: { $type: 'gradient', $value: [{ position: 0, color: '#ff0000' }] } }] } },
      modifiers: { M: { contexts: {} } },
      resolutionOrder: [{ $ref: '#/sets/S' }, { $ref: '#/modifiers/M' }]
    }
    const plan = planImport(doc)
    expect(plan.warnings.some(w => w.includes('modifier has no contexts'))).toBe(true)
    expect(plan.warnings.some(w => w.includes('not representable'))).toBe(true)
  })
})

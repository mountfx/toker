import { describe, expect, it } from 'vitest'
import { planImport } from '../src/import'
import { EXT_KEY, type Tree } from '@token-schema/core'

const TREE: Tree = {
  Color: {
    $extensions: { [EXT_KEY]: { modes: ['light', 'dark'], axes: { theme: { encoding: 'mode', values: ['light', 'dark'] } } } },
    bg: {
      $extensions: { [EXT_KEY]: { modeMap: true } },
      light: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } },
      dark: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.0431, 0.0431, 0.0431], hex: '#0b0b0b' } }
    },
    fg: { $type: 'color', $value: '{Color.bg}' },
    faded: {
      $type: 'color',
      $value: { colorSpace: 'srgb', components: { $ref: '#/Color/fg/$value/components' }, alpha: 0.5 }
    },
    wash: {
      $type: 'color',
      $value: {
        colorSpace: 'srgb',
        components: { $ref: '#/Color/fg/$value/components' },
        alpha: { $ref: '#/Opacity/half/$value' }
      }
    }
  },
  Opacity: {
    $extensions: { [EXT_KEY]: { modes: ['Default'] } },
    half: { $type: 'number', $value: 50 }
  },
  Typography: {
    $extensions: { [EXT_KEY]: { modes: ['Default'] } },
    font: { $type: 'fontFamily', $value: 'Inter, sans-serif' },
    sizes: {
      sm: { $type: 'dimension', $value: { value: 14, unit: 'px' } }
    },
    enabled: { $type: 'boolean', $value: true }
  }
}

describe('planImport', () => {
  it('reads modes from metadata and warns when absent', () => {
    const plan = planImport(TREE)
    const color = plan.collections.find(c => c.name === 'Color')!
    expect(color.modes).toEqual(['light', 'dark'])
    const opacity = plan.collections.find(c => c.name === 'Opacity')!
    expect(opacity.modes).toEqual(['Default'])
    const bare = planImport({ X: { a: { $type: 'number', $value: 1 } } })
    expect(bare.warnings.some(w => w.includes('no "modes" metadata'))).toBe(true)
    expect(bare.collections[0]?.modes).toEqual(['Default'])
  })

  it('converts values: aliases to figma paths, colors to components, dimensions to numbers', () => {
    const plan = planImport(TREE)
    const color = plan.collections.find(c => c.name === 'Color')!
    const bg = color.variables.find(v => v.name === 'bg')!
    expect(bg.type).toBe('COLOR')
    expect(bg.values.light).toEqual({ kind: 'literal', value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } })
    const fg = color.variables.find(v => v.name === 'fg')!
    expect(fg.values.light).toEqual({ kind: 'alias', path: 'Color/bg' })
    const faded = color.variables.find(v => v.name === 'faded')!
    expect(faded.values.dark).toEqual({ kind: 'alias', path: 'Color/fg', alpha: 0.5 })
    const wash = color.variables.find(v => v.name === 'wash')!
    expect(wash.values.light).toEqual({ kind: 'alias', path: 'Color/fg', alpha: 'Opacity/half' })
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
  })

  it('surfaces provenance and descriptions for the description fields', () => {
    const withProv: Tree = {
      Layout: {
        $extensions: { [EXT_KEY]: { modes: ['Default'] } },
        $description: 'layout tokens',
        'radius-sm': {
          $type: 'dimension',
          $value: { value: 6, unit: 'px' },
          $description: 'small radius',
          $extensions: { [EXT_KEY]: { formula: '{Layout.radius} * 0.6' } }
        }
      }
    }
    const plan = planImport(withProv)
    const layout = plan.collections.find(c => c.name === 'Layout')!
    // collections cannot carry descriptions (no VariableCollection.description
    // in the plugin API) — the tree's collection $description is dropped with
    // a warning; variables keep theirs
    expect(layout.description).toBeUndefined()
    expect(plan.warnings.some(w => w.includes('collection descriptions are not supported'))).toBe(true)
    const radiusSm = layout.variables.find(v => v.name === 'radius-sm')!
    expect(radiusSm.description).toBe('small radius')
    expect(radiusSm.provenance).toEqual({ formula: '{Layout.radius} * 0.6' })
  })

  it('sorts collections and variables naturally', () => {
    const plan = planImport({
      B: { $extensions: { [EXT_KEY]: { modes: ['Default'] } }, x: { $type: 'number', $value: 1 } },
      A2: { $extensions: { [EXT_KEY]: { modes: ['Default'] } }, x: { $type: 'number', $value: 1 } },
      A10: { $extensions: { [EXT_KEY]: { modes: ['Default'] } }, x: { $type: 'number', $value: 1 } }
    })
    expect(plan.collections.map(c => c.name)).toEqual(['A2', 'A10', 'B'])
  })

  it('warns on empty groups and mode gaps', () => {
    const plan = planImport({
      X: {
        $extensions: { [EXT_KEY]: { modes: ['light', 'dark'] } },
        empty: {},
        gap: { $extensions: { [EXT_KEY]: { modeMap: true } }, light: { $type: 'number', $value: 1 } }
      }
    })
    expect(plan.warnings.some(w => w.includes('empty group'))).toBe(true)
    expect(plan.warnings.some(w => w.includes('no value for mode "dark"'))).toBe(true)
  })
})

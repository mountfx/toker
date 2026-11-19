import { describe, it, expect } from 'vitest'
import { planImport, compareNatural } from '../src/import'
import { exportTokenTree } from '../src/export'
import type { FigmaOutput } from '../src/figma-types'

describe('import ordering', () => {
  it('sorts numeric increments numerically, not lexically', () => {
    const plan = planImport({
      Color: {
        modes: ['Mode 1'],
        neutral: { '950': '#0a0a0a', '50': '#fafafa', '900': '#171717', '100': '#e5e5e5' }
      }
    })
    expect(plan.collections[0].variables.map(v => v.name)).toEqual([
      'neutral/50',
      'neutral/100',
      'neutral/900',
      'neutral/950'
    ])
  })

  it('sorts segments alphabetically and digits before letters', () => {
    const plan = planImport({
      Tokens: {
        modes: ['Default'],
        base: { white: '#ffffff', black: '#000000' },
        radii: { lg: 12, '2xl': 24, md: 8 }
      }
    })
    expect(plan.collections[0].variables.map(v => v.name)).toEqual([
      'base/black',
      'base/white',
      'radii/2xl',
      'radii/lg',
      'radii/md'
    ])
  })

  it('sorts collections by name regardless of json key order', () => {
    const plan = planImport({
      Typography: { modes: ['Mode 1'], font: 'Inter' },
      Color: { modes: ['Mode 1'], base: '#ffffff' },
      Scheme: { modes: ['Mode 1'], a: '#ffffff' }
    })
    expect(plan.collections.map(c => c.name)).toEqual(['Color', 'Scheme', 'Typography'])
  })

  it('compares natural chunks directly', () => {
    expect(compareNatural('50', '100')).toBeLessThan(0)
    expect(compareNatural('2xl', 'lg')).toBeLessThan(0)
    expect(compareNatural('black', 'white')).toBeLessThan(0)
    expect(compareNatural('Mode 1', 'Mode 10')).toBeLessThan(0)
    expect(compareNatural('Mode 2', 'Mode 10')).toBeLessThan(0)
  })
})

describe('planImport', () => {
  it('infers variable types from literal values', () => {
    const plan = planImport({
      c: {
        modes: ['Default'],
        hex: '#1a3340',
        count: 12,
        flag: true,
        label: 'Inter'
      }
    })
    expect(plan.warnings).toEqual([])
    const vars = Object.fromEntries(plan.collections[0].variables.map(v => [v.name, v]))
    expect(vars.hex.type).toBe('COLOR')
    expect(vars.count.type).toBe('FLOAT')
    expect(vars.flag.type).toBe('BOOLEAN')
    expect(vars.label.type).toBe('STRING')
    expect(plan.collections[0].variables.map(v => v.name).sort()).toEqual(['count', 'flag', 'hex', 'label'])
  })

  it('nests name segments into variable names', () => {
    const plan = planImport({
      Color: {
        modes: ['Mode 1'],
        neutral: { '50': '#fafafa', '900': '#1a3340' },
        static: { white: '#ffffff' }
      }
    })
    expect(plan.warnings).toEqual([])
    const names = plan.collections[0].variables.map(v => v.name).sort()
    expect(names).toEqual(['neutral/50', 'neutral/900', 'static/white'])
  })

  it('reads collection modes from the metadata key', () => {
    const plan = planImport({
      Scheme: {
        modes: ['Neutral', 'Blue', 'Pink', 'Green'],
        'primary-light': { Neutral: '#2a424d', Blue: '#027dbb' }
      }
    })
    expect(plan.warnings).toEqual([])
    expect(plan.collections[0].modes).toEqual(['Neutral', 'Blue', 'Pink', 'Green'])
  })

  it('treats leaf objects within the mode set as per-mode values', () => {
    const plan = planImport({
      Mode: {
        modes: ['Light', 'Dark'],
        background: { Light: '#ffffff', Dark: '#0a0a0a' }
      }
    })
    expect(plan.warnings).toEqual([])
    const v = plan.collections[0].variables[0]
    expect(v.name).toBe('background')
    expect(v.type).toBe('COLOR')
    expect(v.values).toEqual({ Light: '#ffffff', Dark: '#0a0a0a' })
  })

  it('accepts mode maps regardless of key case', () => {
    const plan = planImport({
      Mode: {
        modes: ['Light', 'Dark'],
        background: { light: '#ffffff', dark: '#0a0a0a' }
      }
    })
    expect(plan.warnings).toEqual([])
    const v = plan.collections[0].variables[0]
    expect(v.values).toEqual({ Light: '#ffffff', Dark: '#0a0a0a' })
  })

  it('does not mistake numeric sibling variables for mode maps', () => {
    const plan = planImport({
      Color: {
        modes: ['Mode 1'],
        neutral: { '50': '#fafafa', '100': '#e7eef1' }
      }
    })
    expect(plan.warnings).toEqual([])
    const names = plan.collections[0].variables.map(v => v.name)
    expect(names).toEqual(['neutral/50', 'neutral/100'])
  })

  it('fills collapsed values across every mode', () => {
    const plan = planImport({
      Color: { modes: ['Mode 1'], base: { white: '#ffffff' } },
      Scheme: {
        modes: ['Light', 'Dark'],
        'primary-foreground-light': { $path: 'Color/base/white' }
      }
    })
    expect(plan.warnings).toEqual([])
    const v = plan.collections.find(c => c.name === 'Scheme')!.variables[0]
    expect(v.values).toEqual({
      Light: { $path: 'Color/base/white' },
      Dark: { $path: 'Color/base/white' }
    })
  })

  it('infers alpha refs as COLOR with the alpha carried into the values', () => {
    const plan = planImport({
      Color: {
        modes: ['Mode 1'],
        neutral: { '900': '#1a3340' },
        static: { black: '#000000' }
      },
      Scheme: {
        modes: ['Light', 'Dark'],
        scrim: { light: { $path: 'Color/neutral/900', alpha: 0.06 }, dark: { $path: 'Color/static/black', alpha: 0.4 } }
      }
    })
    expect(plan.warnings).toEqual([])
    const v = plan.collections.find(c => c.name === 'Scheme')!.variables[0]
    expect(v.type).toBe('COLOR')
    expect(v.values.Light).toEqual({ $path: 'Color/neutral/900', alpha: 0.06 })
  })

  it('resolves ref types through chains with a cycle guard', () => {
    const plan = planImport({
      a: {
        modes: ['Default'],
        base: '#171717',
        middle: { $path: 'a/base' },
        top: { $path: 'a/middle' }
      },
      b: {
        modes: ['Default'],
        loop1: { $path: 'b/loop2' },
        loop2: { $path: 'b/loop1' }
      }
    })
    const vars = Object.fromEntries(
      plan.collections.flatMap(c => c.variables).map(v => [v.name, v])
    )
    expect(vars.top.type).toBe('COLOR')
    expect(vars.loop1.type).toBe('STRING')
    expect(plan.warnings.some(w => w.includes('cyclic reference'))).toBe(true)
  })

  it('warns on missing ref targets and defaults to STRING', () => {
    const plan = planImport({
      a: { modes: ['Default'], broken: { $path: 'nowhere/thing' } }
    })
    const v = plan.collections[0].variables[0]
    expect(v.type).toBe('STRING')
    expect(plan.warnings.some(w => w.includes('is not a token'))).toBe(true)
  })

  it('plans alpha references as COLOR and preserves the referenced alpha', () => {
    const plan = planImport({
      Color: {
        modes: ['Mode 1'],
        neutral: { '900': '#1a3340' }
      },
      Layout: { modes: ['Mode 1'], pct: 40 },
      Scheme: {
        modes: ['Light', 'Dark'],
        scrim: { light: { $path: 'Color/neutral/900', alpha: { $path: 'Layout/pct' } } }
      }
    })
    expect(plan.warnings).toEqual([])
    const v = plan.collections.find(c => c.name === 'Scheme')!.variables[0]
    expect(v.type).toBe('COLOR')
    expect(v.values.Light).toEqual({ $path: 'Color/neutral/900', alpha: { $path: 'Layout/pct' } })
  })

  it('warns when an alpha reference points at nothing', () => {
    const plan = planImport({
      Color: { modes: ['Mode 1'], base: '#3b82f6' },
      Scheme: {
        modes: ['Light', 'Dark'],
        scrim: { light: { $path: 'Color/base', alpha: { $path: 'Layout/missing' } } }
      }
    })
    const v = plan.collections.find(c => c.name === 'Scheme')!.variables[0]
    expect(v.values.Light).toEqual({ $path: 'Color/base', alpha: { $path: 'Layout/missing' } })
    expect(plan.warnings.some(w => w.includes('alpha reference "Layout/missing" is not a token'))).toBe(true)
  })

  it('ignores description keys', () => {
    const plan = planImport({
      c: {
        modes: ['Default'],
        description: 'this is not a variable',
        a: '#111111'
      }
    })
    expect(plan.collections[0].variables.map(v => v.name)).toEqual(['a'])
  })

  it('falls back to a Default mode without the modes metadata', () => {
    const plan = planImport({
      c: { a: '#111111' } as never
    })
    expect(plan.collections[0].modes).toEqual(['Default'])
    expect(plan.warnings.some(w => w.includes('no "modes" metadata'))).toBe(true)
  })

  it('plans an empty tree without warnings', () => {
    const plan = planImport({})
    expect(plan.collections).toEqual([])
    expect(plan.warnings).toEqual([])
  })

  it('round-trips an exported tree back into the same plan structure', () => {
    const figma: FigmaOutput = {
      collections: [
        {
          name: 'Color',
          modes: ['Mode 1'],
          hiddenFromPublishing: true,
          variables: [
            { name: 'neutral/900', type: 'COLOR', values: { 'Mode 1': '#1a3340' } },
            { name: 'base/white', type: 'COLOR', values: { 'Mode 1': '#ffffff' } }
          ]
        },
        {
          name: 'Scheme',
          modes: ['Neutral', 'Blue'],
          hiddenFromPublishing: true,
          variables: [
            {
              name: 'scrim-light',
              type: 'COLOR',
              values: {
                Neutral: { color: { $alias: 'Color/neutral/900' }, opacity: 6 },
                Blue: { color: { $alias: 'Color/neutral/900' }, opacity: 6 }
              }
            }
          ]
        }
      ]
    }
    const { tree } = exportTokenTree(figma)
    const plan = planImport(tree)
    expect(plan.warnings).toEqual([])
    const color = plan.collections.find(c => c.name === 'Color')!
    expect(color.modes).toEqual(['Mode 1'])
    const scheme = plan.collections.find(c => c.name === 'Scheme')!
    const scrim = scheme.variables.find(v => v.name === 'scrim-light')!
    expect(scrim.type).toBe('COLOR')
    expect(scrim.values).toEqual({
      Neutral: { $path: 'Color/neutral/900', alpha: 0.06 },
      Blue: { $path: 'Color/neutral/900', alpha: 0.06 }
    })
  })

  it('round-trips alpha references through export and plan', () => {
    const figma: FigmaOutput = {
      collections: [
        {
          name: 'Color',
          modes: ['Mode 1'],
          hiddenFromPublishing: true,
          variables: [
            { name: 'neutral/900', type: 'COLOR', values: { 'Mode 1': '#1a3340' } }
          ]
        },
        {
          name: 'Layout',
          modes: ['Mode 1'],
          hiddenFromPublishing: true,
          variables: [
            { name: 'pct', type: 'FLOAT', values: { 'Mode 1': 40 } }
          ]
        },
        {
          name: 'Scheme',
          modes: ['Neutral', 'Blue'],
          hiddenFromPublishing: true,
          variables: [
            {
              name: 'overlay-light',
              type: 'COLOR',
              values: {
                Neutral: { color: { $alias: 'Color/neutral/900' }, opacity: { $alias: 'Layout/pct' } },
                Blue: { color: { $alias: 'Color/neutral/900' }, opacity: { $alias: 'Layout/pct' } }
              }
            }
          ]
        }
      ]
    }
    const { tree } = exportTokenTree(figma)
    const plan = planImport(tree)
    expect(plan.warnings).toEqual([])
    const scheme = plan.collections.find(c => c.name === 'Scheme')!
    const overlay = scheme.variables.find(v => v.name === 'overlay-light')!
    expect(overlay.type).toBe('COLOR')
    expect(overlay.values).toEqual({
      Neutral: { $path: 'Color/neutral/900', alpha: { $path: 'Layout/pct' } },
      Blue: { $path: 'Color/neutral/900', alpha: { $path: 'Layout/pct' } }
    })
  })
})

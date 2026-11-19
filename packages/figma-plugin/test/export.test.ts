import { describe, it, expect } from 'vitest'
import { exportTokenTree } from '../src/export'
import type { FigmaOutput } from '../src/figma-types'

function collection(name: string, modes: string[], variables: FigmaOutput['collections'][number]['variables']): FigmaOutput['collections'][number] {
  return { name, modes, hiddenFromPublishing: false, variables }
}

describe('exportTokenTree', () => {
  it('maps aliases to $path references, keeping figma names as-is', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Mode 1'], [
          { name: 'neutral/900', type: 'COLOR', values: { 'Mode 1': '#1a3340' } }
        ]),
        collection('Theme', ['Light'], [
          { name: 'base/foreground-light', type: 'COLOR', values: { Light: { $alias: 'Color/neutral/900' } } }
        ])
      ]
    }
    const { tree, warnings, stats } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(stats.aliases).toBe(1)
    expect((tree.Theme.base as Record<string, unknown>)['foreground-light']).toEqual({ $path: 'Color/neutral/900' })
  })

  it('maps composed aliased color + literal percent opacity to $path + alpha', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Default'], [
          { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } }
        ]),
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'overlay-light',
            type: 'COLOR',
            values: {
              Neutral: { color: { $alias: 'Color/base' }, opacity: 50 },
              Blue: { color: { $alias: 'Color/base' }, opacity: 50 }
            }
          }
        ])
      ]
    }
    const { tree, warnings, stats } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(stats.composed).toBe(2)
    expect(tree.Scheme['overlay-light']).toEqual({ $path: 'Color/base', alpha: 0.5 })
  })

  it('preserves opacity aliases as alpha references', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Default'], [
          { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } }
        ]),
        collection('Layout', ['Default'], [
          { name: 'pct', type: 'FLOAT', values: { Default: 40 } }
        ]),
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'overlay-light',
            type: 'COLOR',
            values: {
              Neutral: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/pct' } },
              Blue: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/pct' } }
            }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(tree.Scheme['overlay-light']).toEqual({
      $path: 'Color/base',
      alpha: { $path: 'Layout/pct' }
    })
  })

  it('keeps the alpha reference mode-agnostic regardless of the numeric variable\'s modes', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Default'], [
          { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } }
        ]),
        collection('Layout', ['Light', 'Dark'], [
          { name: 'pct', type: 'FLOAT', values: { Light: 10, Dark: 80 } }
        ]),
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'overlay-light',
            type: 'COLOR',
            values: {
              Neutral: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/pct' } },
              Blue: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/pct' } }
            }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    // the reference resolves per mode inside figma — nothing is baked here
    expect(tree.Scheme['overlay-light']).toEqual({
      $path: 'Color/base',
      alpha: { $path: 'Layout/pct' }
    })
  })

  it('resolves the alpha reference for literal colors (no reference-preserving representation)', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Layout', ['Default'], [
          { name: 'pct', type: 'FLOAT', values: { Default: 40 } }
        ]),
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'scrim-light',
            type: 'COLOR',
            values: {
              Neutral: { color: '#171717', opacity: { $alias: 'Layout/pct' } },
              Blue: { color: '#171717', opacity: { $alias: 'Layout/pct' } }
            }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(tree.Scheme['scrim-light']).toBe('#17171766')
  })

  it('emits broken opacity aliases as references for the import to report', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Default'], [
          { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } }
        ]),
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'overlay-light',
            type: 'COLOR',
            values: {
              Neutral: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/missing' } },
              Blue: { color: { $alias: 'Color/base' }, opacity: { $alias: 'Layout/missing' } }
            }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(tree.Scheme['overlay-light']).toEqual({
      $path: 'Color/base',
      alpha: { $path: 'Layout/missing' }
    })
  })

  it('flattens literal color + percent opacity into 8-digit hex', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'scrim-light',
            type: 'COLOR',
            values: {
              Neutral: { color: '#171717', opacity: 6 },
              Blue: { color: '#171717', opacity: 6 }
            }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(tree.Scheme['scrim-light']).toBe('#1717170f')
  })

  it('multiplies a literal color alpha by the composed opacity', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Scheme', ['Neutral', 'Blue'], [
          {
            name: 'veil-light',
            type: 'COLOR',
            values: {
              Neutral: { color: '#ffffff80', opacity: 50 },
              Blue: { color: '#ffffff80', opacity: 50 }
            }
          }
        ])
      ]
    }
    const { tree } = exportTokenTree(figma)
    // a = 0x80/255 ~ 0.502, x 0.5 -> 0x40
    expect(tree.Scheme['veil-light']).toBe('#ffffff40')
  })

  it('keeps differing mode values as mode-keyed variants and collapses equal ones', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Default'], [
          { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } },
          { name: 'alt', type: 'COLOR', values: { Default: '#10b981' } }
        ]),
        collection('Mode', ['Light', 'Dark'], [
          { name: 'equal', type: 'COLOR', values: { Light: '#111111', Dark: '#111111' } },
          {
            name: 'switch',
            type: 'COLOR',
            values: { Light: { $alias: 'Color/base' }, Dark: { $alias: 'Color/alt' } }
          }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    expect(tree.Mode.equal).toBe('#111111')
    expect(tree.Mode.switch).toEqual({
      Light: { $path: 'Color/base' },
      Dark: { $path: 'Color/alt' }
    })
  })

  it('handles non-canonical naming without skips, preserving case and spaces', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('My Colors!', ['Mode 1'], [
          { name: '50', type: 'COLOR', values: { 'Mode 1': '#fafafa' } },
          { name: 'deep space / hero', type: 'COLOR', values: { 'Mode 1': 42 } },
          { name: 'flag', type: 'BOOLEAN', values: { 'Mode 1': true } }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings).toEqual([])
    const group = tree['My Colors!'] as Record<string, unknown>
    expect(group['50']).toBe('#fafafa')
    // segments are kept exactly as figma spells them, spaces included
    expect(group['deep space ']).toEqual({ ' hero': 42 })
    expect(group.flag).toBe(true)
  })

  it('warns on value/group name collisions and keeps the last writer', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('C', ['Default'], [
          { name: 'a/b', type: 'COLOR', values: { Default: '#111111' } },
          { name: 'a/b/c', type: 'COLOR', values: { Default: '#222222' } }
        ])
      ]
    }
    const { tree, warnings } = exportTokenTree(figma)
    expect(warnings.some(w => w.includes('both a value and a group'))).toBe(true)
    expect((tree.C.a as Record<string, unknown>).b).toEqual({ c: '#222222' })
  })

  it('emits the modes metadata key on every collection', () => {
    const figma: FigmaOutput = {
      collections: [
        collection('Color', ['Mode 1'], [
          { name: 'base', type: 'COLOR', values: { 'Mode 1': '#3b82f6' } }
        ]),
        collection('Mode', ['Light', 'Dark'], [
          { name: 'equal', type: 'COLOR', values: { Light: '#111111', Dark: '#111111' } }
        ])
      ]
    }
    const { tree } = exportTokenTree(figma)
    expect((tree.Color as Record<string, unknown>).modes).toEqual(['Mode 1'])
    expect((tree.Mode as Record<string, unknown>).modes).toEqual(['Light', 'Dark'])
  })

  it('reports an empty file explicitly', () => {
    const { tree, warnings, stats } = exportTokenTree({ collections: [] })
    expect(tree).toEqual({})
    expect(stats).toEqual({ aliases: 0, composed: 0, literals: 0 })
    expect(warnings).toEqual([])
  })
})

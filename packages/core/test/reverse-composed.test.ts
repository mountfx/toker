import { describe, it, expect } from 'vitest'
import { reverseMapFigma, materializeTree } from '../src/index'

const composedFigma = {
  collections: [
    {
      name: 'Color',
      modes: ['Default'],
      hiddenFromPublishing: true,
      variables: [
        { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } },
        { name: 'dark', type: 'COLOR', values: { Default: '#171717' } }
      ]
    },
    {
      name: 'Layout',
      modes: ['Default'],
      hiddenFromPublishing: true,
      variables: [{ name: 'pct', type: 'FLOAT', values: { Default: 40 } }]
    },
    {
      name: 'Scheme',
      modes: ['Brand', 'Ocean'],
      hiddenFromPublishing: true,
      variables: [
        {
          name: 'overlay-light',
          type: 'COLOR',
          values: {
            Brand: { color: { $alias: 'Color/base' }, opacity: 50 },
            Ocean: { color: { $alias: 'Color/base' }, opacity: 50 }
          }
        },
        {
          name: 'overlay-dark',
          type: 'COLOR',
          values: {
            Brand: { color: { $alias: 'Color/dark' }, opacity: 6 },
            Ocean: { color: { $alias: 'Color/dark' }, opacity: 6 }
          }
        },
        {
          name: 'scrim-light',
          type: 'COLOR',
          values: {
            Brand: { color: '#171717', opacity: 6 },
            Ocean: { color: '#171717', opacity: 6 }
          }
        },
        {
          name: 'scrim-dark',
          type: 'COLOR',
          values: {
            Brand: { color: '#000000', opacity: 40 },
            Ocean: { color: '#000000', opacity: 40 }
          }
        },
        {
          name: 'veil-light',
          type: 'COLOR',
          values: {
            Brand: { color: '#ffffff80', opacity: 50 },
            Ocean: { color: '#ffffff80', opacity: 50 }
          }
        },
        {
          name: 'veil-dark',
          type: 'COLOR',
          values: {
            Brand: { color: '#ffffff80', opacity: 50 },
            Ocean: { color: '#ffffff80', opacity: 50 }
          }
        }
      ]
    },
    {
      name: 'Mode',
      modes: ['Light', 'Dark'],
      hiddenFromPublishing: false,
      variables: [
        {
          name: 'overlay',
          type: 'COLOR',
          values: {
            Light: { color: { $alias: 'Scheme/overlay-light' }, opacity: 50 },
            Dark: { color: { $alias: 'Scheme/overlay-dark' }, opacity: { $alias: 'Layout/pct' } }
          }
        }
      ]
    }
  ]
}

describe('composed color values (VariableComposedColor)', () => {
  it('reconstructs alpha modifiers from aliased color + literal percent opacity', () => {
    const { schema, warnings } = reverseMapFigma(composedFigma)
    expect(warnings).toEqual([])
    const scheme = schema.scheme as Record<string, any>
    expect(scheme.overlay.light).toEqual({ $path: 'color.base', alpha: 0.5 })
    expect(scheme.overlay.dark).toEqual({ $path: 'color.dark', alpha: 0.06 })
  })

  it('flattens literal color + percent opacity into composed hex with alpha', () => {
    const { schema, warnings } = reverseMapFigma(composedFigma)
    expect(warnings).toEqual([])
    const scheme = schema.scheme as Record<string, any>
    expect(scheme.scrim.light).toBe('#1717170f')
  })

  it('multiplies the color literal alpha by the composed opacity', () => {
    const { schema } = reverseMapFigma(composedFigma)
    const scheme = schema.scheme as Record<string, any>
    // #ffffff80 has a = 0x80/255 ~ 0.50196; x 0.5 -> 0x40
    expect(scheme.veil.light).toBe('#ffffff40')
  })

  it('resolves opacity aliases to numeric variables (percent units)', () => {
    const { schema, warnings } = reverseMapFigma(composedFigma)
    expect(warnings).toEqual([])
    const mode = schema.mode as Record<string, any>
    expect(mode.overlay.light).toEqual({ $path: 'scheme.overlay', alpha: 0.5 })
    expect(mode.overlay.dark).toEqual({ $path: 'scheme.overlay', alpha: 0.4 })
  })

  it('reconstructs alpha modifiers from inline-alpha refs (our own figma.json format)', () => {
    const figma = {
      collections: [
        {
          name: 'Color',
          modes: ['Default'],
          hiddenFromPublishing: true,
          variables: [{ name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } }]
        },
        {
          name: 'Mode',
          modes: ['Light', 'Dark'],
          hiddenFromPublishing: false,
          variables: [
            {
              name: 'scrim',
              type: 'COLOR',
              values: {
                Light: { $path: 'color.base', alpha: 0.06 },
                Dark: { $path: 'color.base', alpha: 0.4 }
              }
            }
          ]
        }
      ]
    }
    const { schema, warnings } = reverseMapFigma(figma)
    expect(warnings).toEqual([])
    const mode = schema.mode as Record<string, any>
    expect(mode.scrim.light).toEqual({ $path: 'color.base', alpha: 0.06 })
    expect(mode.scrim.dark).toEqual({ $path: 'color.base', alpha: 0.4 })
  })

  it('materializes the reconstructed schema without issues', () => {
    const { schema, zodIssues } = reverseMapFigma(composedFigma)
    expect(zodIssues).toEqual([])
    expect(() => materializeTree(schema, undefined)).not.toThrow()
  })
})

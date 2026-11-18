import { describe, it, expect } from 'vitest'
import { materializeTree, reverseMapFigma } from '../src/index'

const subsetFigma = {
  collections: [
    {
      name: 'Color',
      modes: ['Default'],
      hiddenFromPublishing: true,
      variables: [
        { name: 'base', type: 'COLOR', values: { Default: '#3b82f6' } },
        { name: 'alt', type: 'COLOR', values: { Default: '#10b981' } }
      ]
    },
    {
      name: 'Scheme',
      modes: ['Brand', 'Ocean'],
      hiddenFromPublishing: true,
      variables: [
        {
          name: 'primary-light',
          type: 'COLOR',
          values: { Brand: { $alias: 'Color/base' }, Ocean: { $alias: 'Color/alt' } }
        },
        {
          name: 'primary-dark',
          type: 'COLOR',
          values: { Brand: { $alias: 'Color/alt' }, Ocean: { $alias: 'Color/base' } }
        }
      ]
    },
    {
      name: 'Mode',
      modes: ['Light', 'Dark', 'Inverted'],
      hiddenFromPublishing: false,
      variables: [
        {
          name: 'primary',
          type: 'COLOR',
          values: {
            Light: { $alias: 'Scheme/primary-light' },
            Dark: { $alias: 'Scheme/primary-dark' },
            Inverted: { $alias: 'Scheme/primary-light' }
          }
        }
      ]
    }
  ]
}

describe('plugin sandbox compatibility', () => {
  it('fills missing variants without structuredClone (unavailable in the figma sandbox)', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'structuredClone')
    delete (globalThis as Record<string, unknown>).structuredClone
    try {
      const { schema, warnings } = reverseMapFigma(subsetFigma)
      const warn = warnings.find(w => w.includes('missing variants'))
      expect(warn).toContain('inverted')
      const scheme = schema.scheme as Record<string, any>
      expect(Object.keys(scheme.primary).sort()).toEqual(['dark', 'inverted', 'light'])
      expect(scheme.primary.inverted).toEqual(scheme.primary.light)
      const mode = schema.mode as Record<string, any>
      expect(mode.primary).toEqual({
        light: { $path: 'scheme.primary' },
        dark: { $path: 'scheme.primary' },
        inverted: { $path: 'scheme.primary.light' }
      })
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'structuredClone', descriptor)
    }
  })

  it('still fills missing variants when structuredClone exists', () => {
    const { schema } = reverseMapFigma(subsetFigma)
    const scheme = schema.scheme as Record<string, any>
    expect(Object.keys(scheme.primary).sort()).toEqual(['dark', 'inverted', 'light'])
  })
})

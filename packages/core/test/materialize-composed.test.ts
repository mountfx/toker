import { describe, it, expect } from 'vitest'
import { materializeTree, shadcnSchema, shadcnData } from '../src/index'

describe('native composed emission (alpha-free base rule)', () => {
  it('emits {$path, alpha} pointing at the base variable, not the scheme hop', () => {
    const { figma } = materializeTree(shadcnSchema, shadcnData)
    const mode = figma.collections.find(c => c.name === 'Mode')!
    const scrim = mode.variables.find(v => v.name === 'scrim')!
    expect(scrim.values).toEqual({
      Light: { $path: 'color.neutral.900', alpha: 0.06 },
      Dark: { $path: 'color.static.black', alpha: 0.4 }
    })
  })

  it('keeps the deeper alpha-free target when alpha flows through a chained ref', () => {
    const { figma } = materializeTree(shadcnSchema, shadcnData)
    // scheme.popover.light refs color.static.white (alpha-free); mode.popover
    // refs scheme.popover — its emission must keep pointing at the base
    const scheme = figma.collections.find(c => c.name === 'Scheme')!
    const popover = scheme.variables.find(v => v.name === 'popover-light')!
    expect(popover.values).toEqual({ Default: { $path: 'color.static.white' } })
  })

  it('falls back to composed hex when a chain stacks alpha modifiers', () => {
    const schema = {
      color: { base: '#171717', black: '#000000' },
      scrims: {
        scrim: {
          light: { $path: 'color.base', alpha: 0.06 },
          dark: { $path: 'color.black', alpha: 0.4 }
        }
      },
      overlay: {
        backdrop: {
          light: { $path: 'scrims.scrim', alpha: 0.5 },
          dark: { $path: 'scrims.scrim', alpha: 0.5 }
        }
      }
    }
    const { figma } = materializeTree(schema, undefined)
    const scrim = figma.collections.find(c => c.name === 'Scrims')!
    expect(scrim.variables[0].values.Default).toEqual({ $path: 'color.base', alpha: 0.06 })
    const overlay = figma.collections.find(c => c.name === 'Overlay')!
    expect(overlay.variables[0].values).toEqual({ Light: '#17171780', Dark: '#00000080' })
  })
})

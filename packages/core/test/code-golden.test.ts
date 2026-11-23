import { describe, expect, it } from 'vitest'
import { outputTargets, schemaTargets, type ConstructData } from '../src/index'

/**
 * Golden output for the two code targets, rendered from every schema target.
 * The emitter unification (and any future rendering change) must keep these
 * byte-identical — that is what the snapshots pin.
 */

const steps11 = (name: string) => Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)
const steps24 = Array.from({ length: 24 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)

const SCHEMES = Object.fromEntries(['pink', 'neutral', 'red', 'crimson'].map(n => [n, steps11(n)]))
const DATA: Record<string, ConstructData> = {
  shadcn: { schemes: SCHEMES, roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' } },
  'shadcn-scheme': { schemes: SCHEMES, roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' } },
  'nuxt-ui': { schemes: SCHEMES, roles: { primary: 'pink', secondary: 'neutral', success: 'pink', info: 'neutral', warning: 'red', error: 'red', neutral: 'neutral' } },
  chakra: { schemes: SCHEMES, roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink', accent: 'crimson', gray: 'neutral', error: 'red', warning: 'red', success: 'pink', info: 'neutral', red: 'red', orange: 'pink', green: 'neutral', blue: 'pink', yellow: 'red', teal: 'neutral', purple: 'pink', pink: 'pink', cyan: 'neutral' } },
  radix: { schemes: { crimson: { light: steps24, dark: steps24 }, neutral: { light: steps24, dark: steps24 } }, roles: { accent: 'crimson', gray: 'neutral' } }
}

describe('golden code output', () => {
  for (const targetName of Object.keys(DATA)) {
    it(`${targetName}: swiftui`, () => {
      const { document, issues } = schemaTargets.find(t => t.name === targetName)!.construct(DATA[targetName])
      expect(issues).toEqual([])
      const result = outputTargets.find(t => t.name === 'swiftui')!.render(document as never)
      expect(result.files[0]?.content).toMatchSnapshot()
    })
    it(`${targetName}: kotlin`, () => {
      const { document, issues } = schemaTargets.find(t => t.name === targetName)!.construct(DATA[targetName])
      expect(issues).toEqual([])
      const result = outputTargets.find(t => t.name === 'kotlin')!.render(document as never)
      expect(result.files[0]?.content).toMatchSnapshot()
    })
  }
})

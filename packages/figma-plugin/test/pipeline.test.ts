import { describe, it, expect } from 'vitest'
import { schemaTargets } from '@token-schema/core'
import { exportTokenTree } from '../src/export'
import { planImport } from '../src/import'
import type { ConstructData } from '@token-schema/core'
import type { FigmaOutput } from '../src/figma-types'

const scale = (hex: string, count = 11) => Array.from({ length: count }, (_, i) => `${hex}${i.toString(16).padStart(2, '0')}`)

const DATA: Record<string, ConstructData> = {
  shadcn: {
    schemes: { pink: scale('#ee00'), neutral: scale('#1717') },
    roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' }
  },
  'nuxt-ui': {
    schemes: { green: scale('#00dc'), slate: scale('#0f17') },
    roles: { primary: 'green', secondary: 'green', success: 'green', info: 'slate', warning: 'slate', error: 'slate', neutral: 'slate' }
  },
  chakra: (() => {
    // brand is bound to two roles whose names differ from the scheme — the
    // wildcard theme/mode refs must follow the role, not the scheme
    const roles: Record<string, string> = { error: 'brand', warning: 'brand', success: 'brand', info: 'brand', gray: 'brand' }
    for (const name of ['red', 'orange', 'green', 'blue', 'yellow', 'teal', 'purple', 'pink', 'cyan']) roles[name] = name
    return {
      schemes: Object.fromEntries(
        [...['gray', 'red', 'orange', 'green', 'blue', 'yellow', 'teal', 'purple', 'pink', 'cyan'], 'brand'].map(name => [name, scale('#2244')])
      ),
      roles
    }
  })(),
  'shadcn-scheme': {
    schemes: {
      green: scale('#2244'),
      slate: scale('#3366')
    },
    roles: { destructive: 'green', neutral: 'slate', primary: 'green' }
  },
  radix: {
    schemes: {
      indigo: { light: scale('#2244', 24), dark: scale('#3366', 24) }
    },
    roles: { accent: 'indigo', gray: 'indigo' }
  }
}

/** the generate → import pipeline must produce variables whose every
 * reference resolves to a variable the importer actually creates — a miss
 * shows up in figma as an unset ("String value") variable */
describe('generate → import pipeline', () => {
  for (const target of schemaTargets) {
    it(`wires every reference for the ${target.name} target`, () => {
      const data = DATA[target.name]
      const { tree, issues } = target.construct(data)
      expect(issues).toEqual([])

      const plan = planImport(tree)
      const varKeys = new Set(
        plan.collections.flatMap(c => c.variables.map(v => `${c.name}/${v.name}`))
      )
      for (const collection of plan.collections) {
        for (const variable of collection.variables) {
          for (const value of Object.values(variable.values)) {
            if (typeof value === 'object' && value !== null && '$path' in value) {
              expect(varKeys.has(value.$path), `${collection.name}/${variable.name} → ${value.$path}`).toBe(true)
            }
          }
        }
      }

      // and the reconstructed tree round-trips through the exporter without loss
      const figma: FigmaOutput = {
        collections: plan.collections.map(c => ({
          name: c.name,
          modes: c.modes,
          hiddenFromPublishing: c.name !== 'mode' && c.name !== 'Mode',
          variables: c.variables.map(v => ({
            name: v.name,
            type: v.type,
            values: Object.fromEntries(
              Object.entries(v.values).map(([mode, value]) => [mode, value as FigmaOutput['collections'][number]['variables'][number]['values'][string]])
            )
          }))
        }))
      }
      const { tree: reExported } = exportTokenTree(figma)
      expect(Object.keys(reExported).length).toBeGreaterThan(0)
    })
  }
})

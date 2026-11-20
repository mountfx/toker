import { describe, expect, it } from 'vitest'
import { schemaTargets, type ConstructData } from '@token-schema/core'
import { planImport } from '../src/import'

/**
 * End to end: schema target → construct → import plan. The generated tree is
 * figma-ready: types are inferred, aliases resolve against the variables the
 * plan creates, and per-mode tokens carry complete mode values.
 */

const PALETTES = {
  pink: ['#fcf6ff', '#f8eaff', '#f1d7ff', '#e8baff', '#dc94fe', '#c776ed', '#ad5cd1', '#8e48ae', '#743b8d', '#5f3273', '#3b1d48'],
  neutral: ['#f8f7f8', '#efeef0', '#e2dfe3', '#cecacf', '#b6aeb9', '#9f95a3', '#867d89', '#6d6571', '#5a535c', '#4a434d', '#2f2831']
}
const DATA: ConstructData = {
  schemes: PALETTES,
  roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' }
}

describe('pipeline: construct → import plan', () => {
  it('shadcn: every alias resolves to a variable the plan creates', () => {
    const { tree, issues } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    expect(issues).toEqual([])
    const plan = planImport(tree)
    expect(plan.warnings).toEqual([])

    // every collection the schema declares exists with its modes
    const names = plan.collections.map(c => c.name)
    for (const key of ['Color', 'Theme', 'Mode', 'Layout', 'Typography']) {
      expect(names).toContain(key)
    }
    const mode = plan.collections.find(c => c.name === 'Mode')!
    expect(mode.modes).toEqual(['light', 'dark'])

    // the alias graph closes: every referenced figma path is a planned variable
    const varKeys = new Set(plan.collections.flatMap(c => c.variables.map(v => `${c.name}/${v.name}`)))
    const refs = plan.collections.flatMap(c =>
      c.variables.flatMap(v => Object.values(v.values).map(val => (val.kind === 'alias' ? val.path : null)))
    ).filter((p): p is string => p !== null)
    for (const ref of refs) {
      expect(varKeys.has(ref), `reference "${ref}" does not resolve`).toBe(true)
    }
  })

  it('shadcn: derived tokens carry formula provenance for the description fields', () => {
    const { tree } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    const plan = planImport(tree)
    const layout = plan.collections.find(c => c.name === 'Layout')!
    const radiusSm = layout.variables.find(v => v.name === 'radius-sm')!
    expect(radiusSm.provenance).toEqual({ formula: '{Layout.radius} * 0.6' })
    expect(radiusSm.type).toBe('FLOAT')
  })

  it('shadcn-scheme: scheme switching lands as figma modes on the Scheme collection', () => {
    const { tree, issues } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct(DATA)
    expect(issues).toEqual([])
    const plan = planImport(tree)
    const scheme = plan.collections.find(c => c.name === 'Scheme')!
    expect(scheme.modes).toEqual(['pink', 'neutral', 'red', 'crimson'].filter(m => m in PALETTES))
    const primaryLight = scheme.variables.find(v => v.name === 'primary-light')!
    // one value per scheme mode — the designer switches the scheme per frame
    expect(primaryLight.values.pink).toEqual({ kind: 'alias', path: 'Color/pink/600' })
    expect(primaryLight.values.neutral).toEqual({ kind: 'alias', path: 'Color/neutral/600' })
    // and Mode.primary aliases the per-scheme variable
    const mode = plan.collections.find(c => c.name === 'Mode')!
    const primary = mode.variables.find(v => v.name === 'primary')!
    expect(primary.values.light).toEqual({ kind: 'alias', path: 'Scheme/primary-light' })
  })

  it('shadcn: radius values survive as numbers and colors as components', () => {
    const { tree } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    const plan = planImport(tree)
    const color = plan.collections.find(c => c.name === 'Color')!
    const pink50 = color.variables.find(v => v.name === 'pink/50')!
    expect(pink50.type).toBe('COLOR')
    expect(pink50.values.Default).toMatchObject({
      kind: 'literal',
      value: { hex: '#fcf6ff' }
    })
  })
})

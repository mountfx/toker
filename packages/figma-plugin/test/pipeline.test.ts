import { describe, expect, it } from 'vitest'
import { schemaTargets, type ConstructData } from '@token-schema/core'
import { planImport } from '../src/import'

/**
 * End to end: schema target → construct (resolver document) → import plan.
 * The document is figma-ready: sets become Default-mode collections,
 * modifiers carry their contexts as modes, and every alias resolves to a
 * variable the plan creates.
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
    const { document, issues } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    expect(issues).toEqual([])
    const plan = planImport(document as never)
    // set/modifier descriptions cannot persist in figma (expected warnings);
    // everything else — especially alias resolution — must be silent
    expect(plan.warnings.filter(w => !w.includes('collection descriptions are not supported'))).toEqual([])

    // the document's sets and modifiers land as collections
    const names = plan.collections.map(c => c.name)
    for (const key of ['palette', 'layout', 'typography', 'theme']) {
      expect(names).toContain(key)
    }
    const theme = plan.collections.find(c => c.name === 'theme')!
    expect(theme.modes).toEqual(['light', 'dark'])

    // the alias graph closes: every referenced figma path is a planned variable
    const varKeys = new Set(plan.collections.flatMap(c => c.variables.map(v => `${c.name}/${v.name}`)))
    const refs = plan.collections.flatMap(c =>
      c.variables.flatMap(v => Object.values(v.values).map(val => (val.kind === 'alias' ? val.path : null)))
    ).filter((p): p is string => p !== null)
    for (const ref of refs) {
      expect(varKeys.has(ref), `reference "${ref}" does not resolve`).toBe(true)
    }
  })

  it('shadcn: derived radius values survive as numbers, colors as components', () => {
    const { document } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    const plan = planImport(document as never)
    const layout = plan.collections.find(c => c.name === 'layout')!
    const radiusSm = layout.variables.find(v => v.name === 'radius-sm')!
    expect(radiusSm.type).toBe('FLOAT')
    expect(radiusSm.values.Default).toEqual({ kind: 'literal', value: 6 })
    const palette = plan.collections.find(c => c.name === 'palette')!
    const pink50 = palette.variables.find(v => v.name === 'Color/pink/50')!
    expect(pink50.type).toBe('COLOR')
    expect(pink50.values.Default).toMatchObject({
      kind: 'literal',
      value: { hex: '#fcf6ff' }
    })
  })

  it('shadcn-scheme: scheme contexts land as figma modes on the scheme collection', () => {
    const { document, issues } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct(DATA)
    expect(issues).toEqual([])
    const plan = planImport(document as never)
    const scheme = plan.collections.find(c => c.name === 'scheme')!
    expect(scheme.modes).toEqual(['pink', 'neutral'])
    const primaryLight = scheme.variables.find(v => v.name === 'primary-light')!
    // one value per scheme mode — the designer switches the scheme per frame
    expect(primaryLight.values.pink).toMatchObject({ kind: 'alias' })
    // theme aliases resolve to the scheme collection's variables
    const theme = plan.collections.find(c => c.name === 'theme')!
    const primary = theme.variables.find(v => v.name === 'primary')!
    expect(primary.values.light).toMatchObject({ kind: 'alias', path: 'scheme/primary-light' })
  })
})

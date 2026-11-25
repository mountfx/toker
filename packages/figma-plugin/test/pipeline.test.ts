import { describe, expect, it } from 'vitest'
import { outputTargets, schemaTargets, resolve, validateResolverDocument, type ConstructData, type ResolverDocument } from '@toker/core'
import { planImport } from '../src/import'
import { exportResolverDoc } from '../src/export'
import type { FigmaOutput, FigmaValue } from '../src/figma-types'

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
    const radiusSm = layout.variables.find(v => v.name === 'radius/sm')!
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

  it('$ref sources expand — a context referencing a set imports its variables', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        base: { sources: [{ radius: { $type: 'number', $value: 8 } }] }
      },
      modifiers: {
        size: {
          contexts: {
            small: [{ $ref: '#/sets/base' }, { gap: { $type: 'number', $value: 4 } }],
            large: [{ $ref: '#/sets/base' }, { gap: { $type: 'number', $value: 8 } }]
          }
        }
      },
      resolutionOrder: [{ $ref: '#/modifiers/size' }]
    }
    const plan = planImport(doc)
    // the set's tokens also land in the set's own collection — figma maps
    // every declared set to a collection, so the flat path exists twice and
    // the plan says which one aliases resolve to
    expect(plan.warnings).toEqual([
      'radius: flat path exists in both "base" and "size" — aliases resolve to "base"'
    ])
    const size = plan.collections.find(c => c.name === 'size')!
    const radius = size.variables.find(v => v.name === 'radius')!
    // the referenced set's token landed in every context
    expect(radius.values.small).toEqual({ kind: 'literal', value: 8 })
    expect(radius.values.large).toEqual({ kind: 'literal', value: 8 })
    expect(size.variables.find(v => v.name === 'gap')).toBeDefined()
  })

  it('an unresolvable $ref source warns instead of silently contributing nothing', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { base: { sources: [{ $ref: '#/sets/missing' }] } },
      resolutionOrder: [{ $ref: '#/sets/base' }]
    }
    const plan = planImport(doc)
    expect(plan.warnings.some(w => w.includes('"#/sets/missing" does not resolve'))).toBe(true)
  })
})

describe('round trip: construct → import plan → figma state → export → resolve', () => {
  /**
   * The workflow: generate from a schema, edit freely in figma, export, and
   * render — references and resolution logic must survive. Without a figma
   * runtime this simulates the state the plugin would have written: variable
   * names/descriptions/values exactly as the plan (and code.ts) produce them.
   */
  function figmaStateOf(plan: ReturnType<typeof planImport>): FigmaOutput {
    return {
      collections: plan.collections.map(c => ({
        name: c.name,
        modes: c.modes,
        hiddenFromPublishing: false,
        variables: c.variables.map(v => ({
          name: v.name,
          type: v.type,
          ...(v.description !== undefined ? { description: v.description } : {}),
          values: Object.fromEntries(
            Object.entries(v.values).map(([mode, val]): [string, FigmaValue] => {
              if (val.kind === 'alias') {
                if (val.alpha === undefined) return [mode, { $alias: val.path }]
                if (typeof val.alpha === 'number') {
                  return [mode, { color: { $alias: val.path }, opacity: val.alpha * 100 }]
                }
                return [mode, { color: { $alias: val.path }, opacity: { $alias: val.alpha } }]
              }
              return [mode, val.value]
            })
          )
        }))
      }))
    }
  }

  it('shadcn-scheme: every alias resolves and dimensions keep their units after the round trip', () => {
    const { document, issues } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct(DATA)
    expect(issues).toEqual([])
    const plan = planImport(document as never)
    const exported = exportResolverDoc(figmaStateOf(plan))
    const doc = exported.document

    // the exported document is a valid resolver document …
    expect(validateResolverDocument(doc)).toEqual([])
    // … whose alias graph closes for every input
    for (const scheme of ['pink', 'neutral']) {
      for (const theme of ['light', 'dark']) {
        const { warnings } = resolve(doc, { scheme, theme })
        expect(warnings.filter(w => w.includes('does not resolve'))).toEqual([])
      }
    }
    // dimension-ness survives: the radius scale is rem again, not unitless —
    // the base is the group's $root, the steps nest beside it
    const layout = doc.sets!.layout.sources[0] as Record<string, any>
    expect(layout.radius.$root.$type).toBe('dimension')
    expect(layout.radius.$root.$value).toEqual({ value: 0.625, unit: 'rem' })
    expect(layout.radius.sm.$value).toEqual({ value: 0.375, unit: 'rem' })
    // the theme modifier still switches the scheme collections by flat path
    const light = doc.modifiers!.theme.contexts.light[0] as Record<string, any>
    expect(light.primary.$value).toBe('{primary-light}')
  })

  it('a user-shaped file: Mode Light/Dark groups reference the palette, composed colors keep references', () => {
    // mirrors the hand-built figma structure: single-mode color collections,
    // a Mode modifier whose Base/Alpha/Custom groups alias the palette, and
    // a same-context chain (Base → Custom → palette)
    const color = (name: string, components: number[]): FigmaVariable => ({
      name, type: 'COLOR', values: { Default: { colorSpace: 'srgb', components: components as [number, number, number] } }
    })
    const figmaState: FigmaOutput = {
      collections: [
        {
          name: 'Color', modes: ['Default'], hiddenFromPublishing: false,
          variables: [
            color('Neutral/950', [0.05, 0.05, 0.06]),
            color('Neutral/100', [0.92, 0.92, 0.94]),
            color('Yellow/500', [0.98, 0.8, 0.2])
          ]
        },
        {
          name: 'Mode', modes: ['Light', 'Dark'], hiddenFromPublishing: false,
          variables: [
            {
              name: 'Base/background', type: 'COLOR',
              values: { Light: { $alias: 'Color/Neutral/950' }, Dark: { $alias: 'Color/Neutral/100' } }
            },
            {
              // a composed color — color alias + opacity (figma's alpha binding)
              name: 'Alpha/backdrop', type: 'COLOR',
              values: {
                Light: { color: { $alias: 'Color/Neutral/950' }, opacity: 50 },
                Dark: { color: { $alias: 'Color/Neutral/100' }, opacity: 50 }
              }
            },
            {
              name: 'Custom/brand', type: 'COLOR',
              values: { Light: { $alias: 'Color/Yellow/500' }, Dark: { $alias: 'Color/Yellow/500' } }
            },
            {
              // same-context chain: Base references Custom, not the palette
              name: 'Base/on-brand', type: 'COLOR',
              values: { Light: { $alias: 'Mode/Custom/brand' }, Dark: { $alias: 'Mode/Custom/brand' } }
            }
          ]
        }
      ]
    }
    const { document, warnings } = exportResolverDoc(figmaState)
    expect(warnings).toEqual([])

    const swift = outputTargets.find(t => t.name === 'swiftui')!.render(document).files[0]!.content
    const light = swift.slice(swift.indexOf('enum Light {'), swift.indexOf('enum Dark {'))
    // plain aliases → identifier references
    expect(light).toContain('static let background = Tokens.Neutral._950')
    // composed → reference + alpha (never deconstructed, never NaN)
    expect(light).toContain('static let backdrop = Tokens.Neutral._950.opacity(0.5)')
    expect(light).toContain('static let brand = Tokens.Yellow._500')
    // the same-context chain stays a reference into the sibling group
    expect(light).toContain('static let onBrand = Tokens.Mode.Light.Custom.brand')
    expect(swift).not.toContain('NaN')

    const css = outputTargets.find(t => t.name === 'tailwind')!.render(document).files[0]!.content
    expect(css).toContain('--base-background: var(--neutral-950);')
    expect(css).toContain('--alpha-backdrop: color-mix(in oklab, var(--neutral-950) 50%, transparent);')
    expect(css).toContain('--base-on-brand: var(--custom-brand);')
    const dark = css.slice(css.indexOf('.dark {'))
    expect(dark).toContain('--base-background: var(--neutral-100);')
    expect(dark).toContain('--alpha-backdrop: color-mix(in oklab, var(--neutral-100) 50%, transparent);')
  })

  it('shadcn: the figma detour ships the same declarations — order may follow figma, values may not change', () => {
    const { document } = schemaTargets.find(t => t.name === 'shadcn')!.construct(DATA)
    const direct = outputTargets.find(t => t.name === 'tailwind')!.render(document as never)
    const roundTripped = exportResolverDoc(figmaStateOf(planImport(document as never)))
    const viaExport = outputTargets.find(t => t.name === 'tailwind')!.render(roundTripped.document)

    // the only export-stage warning is the documented string/boolean boundary
    expect(roundTripped.warnings).toEqual([
      'typography/font-sans: $type "string" is not a DTCG format type — re-declare it in a schema before constructing'
    ])
    // renders are warning-free on both paths
    expect(viaExport.warnings).toEqual(direct.warnings)

    // same declarations and values — collection order follows figma's listing
    // (alphabetical), so byte equality is not the contract; every emitted
    // variable and its value is
    const declarations = (content: string): Map<string, string> => {
      const map = new Map<string, string>()
      for (const line of content.split('\n')) {
        const match = /^\s*(--[\w-]+): (.+);$/.exec(line)
        if (match) map.set(match[1], match[2])
      }
      return map
    }
    const directVars = declarations(direct.files[0].content)
    const exportVars = declarations(viaExport.files[0].content)
    expect(exportVars.size).toBe(directVars.size)
    for (const [name, value] of directVars) {
      expect(exportVars.get(name), name).toBe(value)
    }
  })
})

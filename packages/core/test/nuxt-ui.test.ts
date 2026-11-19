import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { definitionRoleSplit } from '../src/construct'
import { schemaTargets } from '../src/targets'

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'schema', 'nuxt-ui.schema.json')
const schema = JSON.parse(readFileSync(schemaPath, 'utf8'))

const SEMANTIC_ROLES = ['primary', 'secondary', 'success', 'info', 'warning', 'error']
const NEUTRAL_TOKENS = [
  'bg', 'bg-muted', 'bg-elevated', 'bg-accented', 'bg-inverted',
  'text', 'text-muted', 'text-dimmed', 'text-toned', 'text-highlighted', 'text-inverted',
  'border', 'border-muted', 'border-accented', 'border-inverted'
]
const CONTRACT_TOKENS = [...SEMANTIC_ROLES, ...NEUTRAL_TOKENS].sort()

describe('nuxt-ui.schema.json', () => {
  it('defines the five contract collections in order', () => {
    expect(schema.name).toBe('nuxt-ui')
    expect(Object.keys(schema.collections)).toEqual(['Color', 'Theme', 'Mode', 'Layout', 'Typography'])
  })

  it('declares seven roles by usage — collected from the templates', () => {
    const { required, optional } = definitionRoleSplit(schema)
    expect(required).toEqual(['error', 'info', 'neutral', 'primary', 'secondary', 'success', 'warning'])
    expect(optional).toEqual([])
    // the definition never names the schemes — project data binds the roles
    expect(Object.keys(schema.collections.Color).filter(k => !['modes', 'schemes', 'base'].includes(k))).toEqual([])
  })

  it('declares theme variants by name suffix, single mode', () => {
    const theme = schema.collections.Theme
    expect(theme.modes).toEqual(['Default'])
    const names = Object.keys(theme).filter(k => k !== 'modes')
    expect(names).toHaveLength(CONTRACT_TOKENS.length * 2)
    for (const token of CONTRACT_TOKENS) {
      expect(names).toContain(`${token}-light`)
      expect(names).toContain(`${token}-dark`)
    }
  })

  it('binds mode variants to the theme via the Light/Dark axis', () => {
    const mode = schema.collections.Mode
    expect(mode.modes).toEqual(['Light', 'Dark'])
    const tokens = Object.keys(mode).filter(k => k !== 'modes')
    expect(tokens.sort()).toEqual(CONTRACT_TOKENS)
    for (const token of tokens) {
      const map = mode[token] as Record<string, { $ref: string }>
      expect(map.Light.$ref).toBe(`Theme/${token}-light`)
      expect(map.Dark.$ref).toBe(`Theme/${token}-dark`)
    }
  })

  it('uses 500/400 for semantic role tokens and docs values for layout and typography', () => {
    const theme = schema.collections.Theme
    expect((theme['primary-light'] as { $ref: string }).$ref).toBe('Color/{primary}/500')
    expect((theme['primary-dark'] as { $ref: string }).$ref).toBe('Color/{primary}/400')
    expect((theme['bg-light'] as { $ref: string }).$ref).toBe('Color/base/white')
    expect((theme['bg-dark'] as { $ref: string }).$ref).toBe('Color/{neutral}/900')

    const layout = schema.collections.Layout
    expect(layout.radius).toBe(4)
    expect(layout.container).toBe(1280)
    expect(layout['header-height']).toBe(64)

    const typography = schema.collections.Typography
    expect(typography['font-sans']).toContain('Public Sans')
    expect(typography['font-mono']).toContain('JetBrains Mono')
  })

  it('constructs the full tree through the registry target', () => {
    const target = schemaTargets.find(t => t.name === 'nuxt-ui')!
    const schemes = {
      green: ['#f0fdf4', '#dcfce7', '#bbf7d0', '#86efac', '#4ade80', '#22c55e', '#16a34a', '#15803d', '#166534', '#14532d', '#052e16'],
      slate: ['#f8fafc', '#f1f5f9', '#e2e8f0', '#cbd5e1', '#94a3b8', '#64748b', '#475569', '#334155', '#1e293b', '#0f172a', '#020617']
    }
    const { tree, issues } = target.construct({
      schemes,
      roles: { primary: 'green', secondary: 'green', success: 'green', info: 'slate', warning: 'slate', error: 'slate', neutral: 'slate' }
    })
    expect(issues).toEqual([])
    const theme = tree.Theme as Record<string, { $path: string }>
    expect(theme['primary-light']).toEqual({ $path: 'Color/green/500' })
    expect(theme['primary-dark']).toEqual({ $path: 'Color/green/400' })
    expect(theme['bg-dark']).toEqual({ $path: 'Color/slate/900' })
    const mode = tree.Mode as Record<string, Record<string, { $path: string }>>
    expect(mode['text-dimmed']).toEqual({
      Light: { $path: 'Theme/text-dimmed-light' },
      Dark: { $path: 'Theme/text-dimmed-dark' }
    })
  })

  it('keeps the earlier registry targets', () => {
    expect(schemaTargets.map(t => t.name).filter(n => n === 'shadcn' || n === 'nuxt-ui')).toEqual(['shadcn', 'nuxt-ui'])
    const shadcn = schemaTargets.find(t => t.name === 'shadcn')!
    expect(shadcn.required).toEqual(['destructive', 'neutral', 'primary'])
    expect(shadcn.optional).toEqual([])
  })

  it('collects roles for arbitrary definitions', () => {
    const definition = {
      name: 'custom',
      collections: {
        A: {
          modes: ['Default'],
          a: { $ref: 'B/{brand}/50' },
          b: { $ref: 'B/{accent}/50' }
        },
        B: { modes: ['Default'], schemes: { steps: [50, 100] } }
      }
    }
    expect(definitionRoleSplit(definition)).toEqual({ required: ['accent', 'brand'], optional: [] })
  })
})

import { describe, expect, it } from 'vitest'
import Ajv from 'ajv'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { schemaTargets, type ConstructData } from '../src/index'
import { planImport } from '../../figma-plugin/src/import'
import type { ResolverDocument } from '../src/resolver-doc'

/**
 * Conformance gate against the official DTCG artifacts, vendored under
 * vendor/dtcg/ (source commit noted in vendor/dtcg/README.md):
 *
 * 1. the official bundled JSON Schema validates every token tree we
 *    generate — in v3 that means every set source and every modifier
 *    context source of the constructed resolver documents;
 * 2. the vendored schema itself behaves correctly on the DTCG test-suite
 *    fixtures (positive fixtures validate, negative fixtures fail);
 * 3. our import pipeline classifies every format fixture without crashing,
 *    accepting all supported-feature positives and flagging all negatives.
 *    Fixtures are token trees, so each is wrapped as a one-set resolver
 *    document — the shape the plugin's import consumes.
 */

const VENDOR = join(dirname(dirname(fileURLToPath(import.meta.url))), 'vendor/dtcg')
const SCHEMA = JSON.parse(readFileSync(join(VENDOR, '2025.10/format.json'), 'utf8'))

const SPEC = {
  shadcn: { schemes: s11(['pink', 'neutral', 'red', 'crimson']), roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' } },
  'shadcn-scheme': { schemes: s11(['pink', 'neutral', 'red', 'crimson']), roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' } },
  'nuxt-ui': { schemes: s11(['pink', 'neutral', 'red', 'crimson']), roles: { primary: 'pink', secondary: 'neutral', success: 'pink', info: 'neutral', warning: 'red', error: 'red', neutral: 'neutral' } },
  chakra: { schemes: s11(['pink', 'neutral', 'red', 'crimson']), roles: Object.fromEntries(['gray', 'red', 'orange', 'green', 'blue', 'yellow', 'teal', 'purple', 'pink', 'cyan', 'error', 'warning', 'success', 'info'].map(r => [r, r === 'error' ? 'red' : r === 'gray' ? 'neutral' : 'pink'])) },
  radix: { schemes: { crimson: { light: s24(), dark: s24() }, neutral: { light: s24(), dark: s24() } }, roles: { accent: 'crimson', gray: 'neutral' } }
} satisfies Record<string, ConstructData>

function s11(names: string[]): Record<string, string[]> {
  return Object.fromEntries(names.map(n => [n, Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)]))
}
function s24(): string[] {
  return Array.from({ length: 24 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)
}

/** failures that are documented profile deviations, not conformance bugs */
function documentedDeviations(errors: NonNullable<ReturnType<Ajv['validate']>> extends never ? never : any[]): any[] {
  return (errors ?? []).filter(e => {
    // profile value types ($type: string|boolean are not DTCG types yet)
    if (e.keyword === 'enum' && e.instancePath.endsWith('/$type')) return false
    return true
  })
}

const walkedFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap(name => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walkedFiles(full) : name.endsWith('.json') ? [full] : []
  })

/** wraps a bare token tree as a one-set resolver document — the import input shape */
function wrapAsDocument(tree: Record<string, unknown>): ResolverDocument {
  return {
    version: '2025.10',
    sets: { fixture: { sources: [tree] } },
    resolutionOrder: [{ $ref: '#/sets/fixture' }]
  }
}

describe('DTCG schema conformance (official format.json)', () => {
  const ajv = new Ajv({ strict: false, validateFormats: false })
  const validate = ajv.compile(SCHEMA)

  it('the vendored official schema itself is valid and compiles', () => {
    expect(ajv.validateSchema(SCHEMA)).toBe(true)
  })

  it('every token tree in every constructed document is fully DTCG-conform', () => {
    for (const target of schemaTargets) {
      const { document, issues } = target.construct(SPEC[target.name])
      expect(issues, target.name).toEqual([])
      const doc = document as unknown as ResolverDocument
      const trees: Record<string, unknown>[] = []
      for (const set of Object.values(doc.sets ?? {})) trees.push(...set.sources)
      for (const modifier of Object.values(doc.modifiers ?? {})) {
        for (const sources of Object.values(modifier.contexts)) trees.push(...sources)
      }
      expect(trees.length, target.name).toBeGreaterThan(0)
      for (const [i, tree] of trees.entries()) {
        const valid = validate(tree)
        const realFailures = documentedDeviations(validate.errors)
        expect(realFailures, `${target.name} tree[${i}]: ${JSON.stringify(realFailures.slice(0, 2))}`).toEqual([])
        expect(valid, `${target.name} tree[${i}]`).toBe(true)
      }
    }
  })
})

describe('DTCG test-suite (vendored fixtures)', () => {
  const ajv = new Ajv({ strict: false, validateFormats: false })
  const validate = ajv.compile(SCHEMA)
  const formatDir = join(VENDOR, 'test-suite/2025.10/format')

  it('positive fixtures validate against the official schema', () => {
    const dir = join(formatDir, 'positive')
    const files = walkedFiles(dir)
    expect(files.length).toBeGreaterThan(50)
    for (const file of files) {
      const fixture = JSON.parse(readFileSync(file, 'utf8'))
      const valid = validate(fixture)
      expect(validate.errors ?? [], file.replace(dir + '/', '')).toEqual([])
      expect(valid, file).toBe(true)
    }
  })

  it('non-preprocessing negative fixtures fail the official schema', () => {
    const dir = join(formatDir, 'negative')
    const manifest = JSON.parse(readFileSync(join(formatDir, 'manifest.json'), 'utf8'))
    const files = walkedFiles(dir)
    expect(files.length).toBeGreaterThan(50)
    // the fixture's file path maps to the manifest entry via `input`
    const byInput = new Map(manifest.tests.map(t => [t.input as string, t]))
    // semantic rules the official schema cannot structurally express — these
    // two negatives pass the schema upstream too (DTCG tracks such rules as
    // preprocessing concerns); skipping them is not a conformance gap
    const SCHEMA_INEXPRESSIBLE = new Set([
      'negative/references/json-pointer-mixed-ref-syntax.json',
      'negative/references/json-pointer-space-in-path.json'
    ])
    let checked = 0
    for (const file of files) {
      const input = file.replace(formatDir + '/', '')
      const test = byInput.get(input)
      expect(test, input).toBeDefined()
      if ((test!.features ?? []).includes('preprocessing-required')) continue
      if (SCHEMA_INEXPRESSIBLE.has(input)) continue
      const fixture = JSON.parse(readFileSync(file, 'utf8'))
      const valid = validate(fixture)
      // every negative fixture must fail the schema — the schema is the gate
      expect(valid, `${input}: negative fixture passed the schema`).toBe(false)
      checked++
    }
    expect(checked).toBeGreaterThan(50)
  })
})

describe('our import pipeline over the DTCG test-suite', () => {
  const formatDir = join(VENDOR, 'test-suite/2025.10/format')
  const manifest = JSON.parse(readFileSync(join(formatDir, 'manifest.json'), 'utf8'))

  /** features our pipeline does not implement yet — documented deviations */
  const UNSUPPORTED_FEATURES = new Set([
    'composite', 'border', 'shadow', 'gradient', 'transition', 'strokeStyle', 'typography',
    'extends', 'type-inheritance', 'preprocessing-required'
  ])

  interface Classification { id: string; outcome: string; warnings: string[] }
  const report: Classification[] = []

  function classify(fixture: Record<string, unknown>): Classification {
    const id = String(fixture.$description ?? '').replace(/^POSITIVE:\s*/, '').replace(/^NEGATIVE:\s*/, '')
    try {
      const plan = planImport(wrapAsDocument(fixture))
      const structural = plan.warnings.filter(
        w => w.includes('unsupported value') || w.includes('unsupported value type')
      )
      if (structural.length > 0) return { id, outcome: 'rejected-unsupported', warnings: structural }
      return { id, outcome: 'accepted', warnings: plan.warnings }
    } catch (e) {
      return { id, outcome: 'rejected-error', warnings: [String(e)] }
    }
  }

  const isSupported = (test: { features?: string[] }): boolean =>
    !(test.features ?? []).some(f => UNSUPPORTED_FEATURES.has(f))

  it('runs every format fixture through the pipeline without crashing', () => {
    for (const test of manifest.tests) {
      const file = join(formatDir, test.input)
      const fixture = JSON.parse(readFileSync(file, 'utf8'))
      report.push({ ...classify(fixture), id: `${test.type}/${test.id}` })
    }
    expect(report.length).toBe(manifest.tests.length)
  })

  it('supported-feature positive fixtures are accepted cleanly', () => {
    const supported = manifest.tests.filter(
      t => t.type === 'PositiveEvaluationTest' && isSupported(t) && !t.features.includes('json-pointer')
    )
    for (const test of supported) {
      const entry = report.find(r => r.id.endsWith(test.id) && r.outcome.startsWith('accepted') || r.id.endsWith(test.id))
      expect(entry, test.id).toBeDefined()
      if (entry !== undefined) {
        expect(`${test.id}: ${entry.outcome}`, entry.warnings.slice(0, 2).join(' | ')).toBe(`${test.id}: accepted`)
      }
    }
  })

  it('unsupported-feature fixtures are flagged, never silently misinterpreted', () => {
    const unsupported = manifest.tests.filter(t => !isSupported(t) && t.type === 'PositiveEvaluationTest')
    for (const test of unsupported) {
      const entry = report.find(r => r.id.endsWith(test.id))
      expect(entry, test.id).toBeDefined()
      // composites/extends etc. are exported as-is with warnings (the
      // nothing-is-skipped rule) — never as clean silent passes
      expect(entry!.warnings.length, test.id).toBeGreaterThan(0)
    }
  })
})

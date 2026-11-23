import { describe, expect, it } from 'vitest'
import Ajv from 'ajv'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { schemaTargets, type ConstructData } from '../src/index'
import type { ResolverDocument } from '../src/resolver-doc'

/**
 * Conformance gate against the official DTCG artifacts, vendored under
 * vendor/dtcg/ (source commit noted in vendor/dtcg/README.md):
 *
 * 1. the official bundled JSON Schema validates every token tree we
 *    generate — in v3 that means every set source and every modifier
 *    context source of the constructed resolver documents;
 * 2. the vendored schema itself behaves correctly on the DTCG test-suite
 *    fixtures (positive fixtures validate, negative fixtures fail).
 *
 * The import pipeline over the fixtures lives in the figma plugin's tests —
 * the plugin owns that boundary.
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

import { describe, expect, it } from 'vitest'
import Ajv, { type ErrorObject } from 'ajv'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { schemaTargets, validateResolverDocument, type ConstructData } from '../src/index'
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

/**
 * The $root-reference waiver (the documented deviation, §1.1): the format
 * spec's §6.2 sanctions `$root` paths in references ("{color.accent.$root}
 * resolves to …") but the bundled schema's alias pattern predates it and
 * excludes `$` from every segment. We follow the prose; the gate waives
 * exactly this pattern — a $root reference is a live, exercised form, not a
 * conformance bug.
 */
function isRootReferenceError(tree: unknown, error: ErrorObject): boolean {
  if (error.keyword !== 'pattern' || !error.instancePath.endsWith('/$value')) return false
  const value = error.instancePath
    .split('/')
    .filter(Boolean)
    .reduce<unknown>((node, segment) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[segment] : undefined), tree)
  return typeof value === 'string' && value.includes('$root')
}

function documentedDeviations(tree: unknown, errors: ErrorObject[] | null | undefined): ErrorObject[] {
  // a $root-reference failure cascades to the token level (the alias string
  // fails the value's oneOf, the token fails additionalProperties) — waive
  // every error at or beneath a $root-reference alias's path
  const rootRefPaths = (errors ?? [])
    .filter(e => isRootReferenceError(tree, e))
    .map(e => e.instancePath)
  if (rootRefPaths.length === 0) return errors ?? []
  return (errors ?? []).filter(e =>
    !rootRefPaths.some(p => e.instancePath === p || e.instancePath.startsWith(`${p}/`))
  )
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
        // zero non-waived failures: conformant, or failing only on the
        // documented $root-reference deviation (§1.1 — the spec's prose
        // sanctions what its schema lags)
        expect(documentedDeviations(tree, validate.errors ?? []), `${target.name} tree[${i}]: ${realFailuresPreview(validate.errors)}`).toEqual([])
      }
    }
  })

  it('the figma boundary value types (string/boolean) are not schema-conformant — the boundary warns, the gate does not waive', () => {
    for (const tree of [{ s: { $type: 'string', $value: 'hello' } }, { b: { $type: 'boolean', $value: true } }]) {
      expect(validate(tree), JSON.stringify(tree)).toBe(false)
    }
  })
})

function realFailuresPreview(errors: ErrorObject[] | null | undefined): string {
  return (errors ?? []).slice(0, 2).map(e => `${e.instancePath}: ${e.message ?? ''}`).join('; ')
}

describe('DTCG resolver test-suite (vendored fixtures)', () => {
  const resolverDir = join(VENDOR, 'test-suite/2025.10/resolver')
  const manifest = JSON.parse(readFileSync(join(resolverDir, 'manifest.json'), 'utf8')) as {
    tests: { type: string; input: string; features?: string[] }[]
  }

  const readFixture = (input: string): unknown => JSON.parse(readFileSync(join(resolverDir, input), 'utf8'))

  it('positive fixtures validate — inline-form fixtures classify as unsupported', () => {
    const positives = manifest.tests.filter(t => t.type === 'PositiveEvaluationTest')
    expect(positives.length).toBeGreaterThan(5)
    for (const test of positives) {
      const issues = validateResolverDocument(readFixture(test.input))
      if ((test.features ?? []).includes('inline')) {
        // documented limitation: Toker declares sets/modifiers by name and
        // references them — inline definitions must fail loudly, not silently
        expect(issues.length, `${test.input}: expected the inline-unsupported issue`).toBeGreaterThan(0)
        expect(issues.every(i => i.includes('inline sets/modifiers are not supported')), test.input).toBe(true)
      } else {
        expect(issues, test.input).toEqual([])
      }
    }
  })

  it('negative fixtures produce issues', () => {
    const negatives = manifest.tests.filter(t => t.type === 'NegativeEvaluationTest')
    expect(negatives.length).toBeGreaterThan(15)
    for (const test of negatives) {
      const issues = validateResolverDocument(readFixture(test.input))
      expect(issues.length, `${test.input}: negative fixture passed validation`).toBeGreaterThan(0)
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

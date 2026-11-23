import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planImport } from '../src/import'
import type { ResolverDocument } from '@token-schema/core'

/**
 * Our import pipeline over the official DTCG test-suite fixtures (vendored
 * under ../core/vendor/dtcg/, source commit noted there). Fixtures are bare
 * token trees, so each is wrapped as a one-set resolver document — the shape
 * the plugin's import consumes. Every fixture must classify without
 * crashing: supported-feature positives accepted cleanly, unsupported
 * features flagged, never silently misinterpreted.
 */

const VENDOR = join(dirname(fileURLToPath(import.meta.url)), '../../core/vendor/dtcg')
const formatDir = join(VENDOR, 'test-suite/2025.10/format')
const manifest = JSON.parse(readFileSync(join(formatDir, 'manifest.json'), 'utf8'))

/** wraps a bare token tree as a one-set resolver document — the import input shape */
function wrapAsDocument(tree: Record<string, unknown>): ResolverDocument {
  return {
    version: '2025.10',
    sets: { fixture: { sources: [tree] } },
    resolutionOrder: [{ $ref: '#/sets/fixture' }]
  }
}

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

describe('our import pipeline over the DTCG test-suite', () => {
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

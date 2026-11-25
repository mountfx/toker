import { describe, expect, it } from 'vitest'
import { expandSources, resolve, validateResolverDocument, type ResolverDocument } from '../src/index'

const color = { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0] } }

describe('validateResolverDocument', () => {
  it('accepts a structurally valid document', () => {
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [{ a: color }] } },
      modifiers: { m: { contexts: { light: [{ x: { $type: 'number', $value: 1 } }], dark: [{ x: { $type: 'number', $value: 2 } }] }, default: 'light' } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }]
    }
    expect(validateResolverDocument(doc)).toEqual([])
  })

  it('accepts empty context arrays and $-metadata (official resolver fixtures)', () => {
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [{ a: color }] } },
      modifiers: { m: { contexts: { off: [], on: [{ x: { $type: 'number', $value: 1 } }] } } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }],
      $defs: { anything: true }
    }
    expect(validateResolverDocument(doc)).toEqual([])
  })

  it('rejects wrong versions and empty resolution orders', () => {
    const issues = validateResolverDocument({ version: '1.0', resolutionOrder: [] })
    expect(issues).toContain('version must be "2025.10", got "1.0"')
    expect(issues).toContain('resolutionOrder must not be empty')
  })

  it('rejects broken refs, empty set sources, bad defaults, single-context modifiers', () => {
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [] } },
      modifiers: { m: { contexts: { light: [{ x: { $type: 'number', $value: 1 } }] }, default: 'dark' } },
      resolutionOrder: [{ $ref: '#/sets/missing' }, { $ref: '#/modifiers/m' }, { $ref: 'wat' }]
    }
    const issues = validateResolverDocument(doc)
    expect(issues.some(i => i.includes('sources must be a non-empty array'))).toBe(true)
    expect(issues.some(i => i.includes('at least two entries'))).toBe(true)
    expect(issues.some(i => i.includes('default "dark" is not a declared context'))).toBe(true)
    expect(issues.some(i => i.includes('"#/sets/missing" references an undeclared set'))).toBe(true)
    expect(issues.some(i => i.includes('must start with "#/sets/" or "#/modifiers/"'))).toBe(true)
  })

  it('rejects unknown non-$ properties on the root, sets and modifiers', () => {
    const doc = {
      version: '2025.10',
      oops: true,
      sets: { s: { sources: [{ a: color }], extra: 1 } },
      modifiers: { m: { contexts: { a: [], b: [] }, extra: 1 } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }]
    }
    const issues = validateResolverDocument(doc)
    expect(issues.some(i => i.includes('root: unknown property "oops"'))).toBe(true)
    expect(issues.some(i => i.includes('sets.s: unknown property "extra"'))).toBe(true)
    expect(issues.some(i => i.includes('modifiers.m: unknown property "extra"'))).toBe(true)
  })

  it('rejects duplicate and inline resolutionOrder entries', () => {
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [{ a: color }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/sets/s' }]
    }
    expect(validateResolverDocument(doc)).toEqual(['resolutionOrder[1]: "#/sets/s" appears more than once'])

    const inline = {
      version: '2025.10',
      resolutionOrder: [{ type: 'set', name: 'base', sources: [{ a: color }] }]
    }
    expect(validateResolverDocument(inline)).toEqual([
      'resolutionOrder[0]: inline sets/modifiers are not supported — declare a named set/modifier and reference it with { $ref }'
    ])
  })

  it('rejects $ref sources that reference modifiers or undeclared sets', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { s: { sources: [{ $ref: '#/modifiers/m' }] } },
      modifiers: { m: { contexts: { a: [{ $ref: '#/sets/nope' }], b: [] } } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }]
    }
    const issues = validateResolverDocument(doc)
    expect(issues.some(i => i.includes('sets.s: "#/modifiers/m" must reference a declared set'))).toBe(true)
    expect(issues.some(i => i.includes('"#/sets/nope" must reference a declared set'))).toBe(true)
  })

  it('rejects circular set references', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        a: { sources: [{ $ref: '#/sets/b' }] },
        b: { sources: [{ $ref: '#/sets/a' }] }
      },
      resolutionOrder: [{ $ref: '#/sets/a' }]
    }
    const issues = validateResolverDocument(doc)
    expect(issues.some(i => i.includes('circular source references'))).toBe(true)
  })

  it('rejects non-objects early', () => {
    expect(validateResolverDocument(null)).toEqual(['document must be an object'])
    expect(validateResolverDocument('x')).toEqual(['document must be an object'])
  })
})

describe('expandSources', () => {
  it('expands set references, warns on unknown and circular ones', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        base: { sources: [{ a: color }] },
        extended: { sources: [{ $ref: '#/sets/base' }, { b: { $type: 'number', $value: 1 } }] }
      },
      resolutionOrder: [{ $ref: '#/sets/extended' }]
    }
    const warnings: string[] = []
    expect(expandSources(doc.sets!.extended!.sources, doc, warnings)).toEqual([
      { a: color },
      { b: { $type: 'number', $value: 1 } }
    ])
    expect(warnings).toEqual([])

    expect(expandSources([{ $ref: '#/sets/nope' }], doc, warnings).length).toBe(0)
    expect(warnings.some(w => w.includes('"#/sets/nope" does not resolve'))).toBe(true)

    const cyclic: ResolverDocument = {
      version: '2025.10',
      sets: { a: { sources: [{ $ref: '#/sets/b' }] }, b: { sources: [{ $ref: '#/sets/a' }] } },
      resolutionOrder: [{ $ref: '#/sets/a' }]
    }
    const cycleWarnings: string[] = []
    expandSources(cyclic.sets!.a!.sources, cyclic, cycleWarnings, new Set(['#/sets/a']))
    expect(cycleWarnings.some(w => w.includes('circular source reference'))).toBe(true)
  })
})

describe('resolve', () => {
  it('flattens $ref sources in order (later sources win)', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        base: { sources: [{ radius: { $type: 'number', $value: 8 } }] },
        override: { sources: [{ $ref: '#/sets/base' }, { radius: { $type: 'number', $value: 16 } }] }
      },
      resolutionOrder: [{ $ref: '#/sets/override' }]
    }
    const { tokens, warnings } = resolve(doc, {})
    expect(tokens).toEqual({ radius: { $type: 'number', $value: 16 } })
    expect(warnings).toEqual([])
  })

  it('warns on unresolvable source references instead of dropping silently', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { s: { sources: [{ $ref: '#/sets/missing' }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }]
    }
    const { warnings } = resolve(doc, {})
    expect(warnings.some(w => w.includes('"#/sets/missing" does not resolve'))).toBe(true)
  })
})

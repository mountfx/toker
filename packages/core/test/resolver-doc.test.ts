import { describe, expect, it } from 'vitest'
import { validateResolverDocument } from '../src/index'

describe('validateResolverDocument', () => {
  it('accepts a structurally valid document', () => {
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [{ a: { $type: 'color', $value: '#ffffff' } }] } },
      modifiers: { m: { contexts: { light: [{ x: { $type: 'number', $value: 1 } }] }, default: 'light' } },
      resolutionOrder: [{ $ref: '#/sets/s' }, { $ref: '#/modifiers/m' }]
    }
    expect(validateResolverDocument(doc)).toEqual([])
  })

  it('rejects wrong versions, broken refs, empty sources, bad defaults', () => {
    expect(validateResolverDocument({ version: '1.0', resolutionOrder: [] })).toEqual([
      'version must be "2025.10", got "1.0"'
    ])
    const doc = {
      version: '2025.10',
      sets: { s: { sources: [] } },
      modifiers: { m: { contexts: {}, default: 'light' } },
      resolutionOrder: [{ $ref: '#/sets/missing' }, { $ref: '#/modifiers/m' }, { $ref: 'wat' }]
    }
    const issues = validateResolverDocument(doc)
    expect(issues.some(i => i.includes('sources must be a non-empty array'))).toBe(true)
    expect(issues.some(i => i.includes('contexts must be an object with at least one context'))).toBe(true)
    expect(issues.some(i => i.includes('default "light" is not a declared context'))).toBe(true)
    expect(issues.some(i => i.includes('"#/sets/missing" references an undeclared set'))).toBe(true)
    expect(issues.some(i => i.includes('must start with "#/sets/" or "#/modifiers/"'))).toBe(true)
  })

  it('rejects non-objects early', () => {
    expect(validateResolverDocument(null)).toEqual(['document must be an object'])
    expect(validateResolverDocument('x')).toEqual(['document must be an object'])
  })
})

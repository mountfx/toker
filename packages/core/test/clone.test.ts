import { describe, expect, it } from 'vitest'
import { deepClone, resolve, type ResolverDocument } from '../src/index'

describe('deepClone', () => {
  it('clones nested structures with no shared references', () => {
    const source = { a: { b: [1, { c: 'x' }] }, d: null, e: true, f: 1.5 }
    const clone = deepClone(source)
    expect(clone).toEqual(source)
    expect(clone).not.toBe(source)
    expect((clone as { a: object }).a).not.toBe(source.a)
    expect((clone as { a: { b: object[] } }).a.b[1]).not.toBe(source.a.b[1])
    // mutating the clone must not touch the source
    ;((clone as { a: { b: { c: string }[] } }).a.b[1]).c = 'mutated'
    expect(source.a.b[1].c).toBe('x')
  })

  it('passes primitives and arrays through', () => {
    expect(deepClone([1, [2, [3]]])).toEqual([1, [2, [3]]])
    expect(deepClone('x')).toBe('x')
    expect(deepClone(0)).toBe(0)
    expect(deepClone(null)).toBe(null)
    expect(deepClone(undefined)).toBe(undefined)
  })
})

describe('resolve() input preservation', () => {
  it('does not mutate the input document', () => {
    // two sets sharing a root key is exactly the merge pattern that once
    // mutated the document's own sources through shared references
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        a: { sources: [{ Color: { base: { white: { $type: 'color', $value: '#ffffff' } } } }] },
        b: { sources: [{ Color: { pink: { '500': { $type: 'color', $value: '#ff0000' } } } }] }
      },
      resolutionOrder: [{ $ref: '#/sets/a' }, { $ref: '#/sets/b' }]
    }
    const { tokens } = resolve(doc, {})
    // the resolution merges both into the flat structure
    expect(Object.keys((tokens as { Color: object }).Color)).toEqual(['base', 'pink'])
    // the document itself is untouched — set a did not gain 'pink'
    expect(Object.keys(((doc.sets!.a.sources[0] as { Color: object }).Color))).toEqual(['base'])
    const before = JSON.stringify(doc.sets)
    resolve(doc, {})
    expect(JSON.stringify(doc.sets)).toBe(before)
  })
})

import { describe, expect, it } from 'vitest'
import { outputTargets } from '../src/index'
import type { ResolverDocument } from '../src/resolver-doc'

function find(name: string) {
  const target = outputTargets.find(t => t.name === name)
  if (!target) throw new Error(`no output target "${name}"`)
  return target
}

const WHITE = { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' }
const BLACK = { colorSpace: 'srgb', components: [0, 0, 0], hex: '#000000' }

const DOC: ResolverDocument = {
  version: '2025.10',
  sets: {
    palette: {
      sources: [
        { Color: { base: { white: { $type: 'color', $value: WHITE }, black: { $type: 'color', $value: BLACK } } } }
      ]
    },
    layout: {
      sources: [
        {
          radius: { $type: 'dimension', $value: { value: 0.625, unit: 'rem' } },
          border: { $type: 'dimension', $value: { value: 1, unit: 'px' } },
          spacing: { '4': { $type: 'dimension', $value: { value: 1, unit: 'rem' } } },
          'radius-lg': { $type: 'dimension', $value: '{radius}' }
        }
      ]
    }
  },
  modifiers: {
    theme: {
      contexts: {
        light: [{ background: { $type: 'color', $value: '{Color.base.white}' }, foreground: { $type: 'color', $value: '{Color.base.black}' } }],
        dark: [{ background: { $type: 'color', $value: '{Color.base.black}' }, foreground: { $type: 'color', $value: '{Color.base.white}' } }]
      }
    }
  },
  resolutionOrder: [
    { $ref: '#/sets/palette' },
    { $ref: '#/sets/layout' },
    { $ref: '#/modifiers/theme' }
  ]
}

describe('registry', () => {
  it('exposes json, tailwind, swiftui and kotlin', () => {
    expect(outputTargets.map(t => t.name)).toEqual(['json', 'tailwind', 'swiftui', 'kotlin'])
    expect(outputTargets.map(t => t.filename)).toEqual(['tokens.json', 'globals.css', 'Tokens.swift', 'Tokens.kt'])
  })
})

describe('json target', () => {
  it('passes the resolver document through verbatim with the format stamp', () => {
    const result = find('json').render(DOC)
    const stamped = { $schema: 'https://designtokens.org/tr/2025.10/format/', ...DOC }
    expect(result.files[0]?.content).toBe(JSON.stringify(stamped, null, 2) + '\n')
  })
})

describe('tailwind target', () => {
  const css = find('tailwind').render(DOC).files[0]?.content ?? ''

  it('emits the tailwind v4 scaffold in shadcn order', () => {
    const order = [
      css.indexOf('@import "tailwindcss"'),
      css.indexOf('@custom-variant dark'),
      css.indexOf('@theme inline'),
      css.indexOf(':root'),
      css.indexOf('\n.dark {')
    ]
    expect(order.every(i => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('uses flat shadcn-style names with oklch values', () => {
    expect(css).toContain('  --radius: 0.625rem;')
    expect(css).toContain('  --background: oklch(1 0 0);')
    expect(css).toContain('  --foreground: oklch(0 0 0);')
  })

  it('emits declared units verbatim — rem scales, px hairlines do not', () => {
    expect(css).toContain('  --border: 1px;')
  })

  it('keeps semantic group names — only type-family and modifier namespaces strip', () => {
    expect(css).toContain('  --spacing-4: 1rem;')
    expect(css).toContain('  --base-white: oklch(1 0 0);')
    expect(css).toContain('  --background: oklch(1 0 0);')
  })

  it('keeps semantic group names — only type-family and modifier namespaces strip', () => {
    expect(css).toContain('  --base-white: oklch(1 0 0);')
    expect(css).toContain('  --background: oklch(1 0 0);')
  })

  it('bakes the dark context into .dark', () => {
    const dark = css.slice(css.indexOf('.dark {'))
    expect(dark).toContain('  --background: oklch(0 0 0);')
    expect(dark).toContain('  --foreground: oklch(1 0 0);')
  })

  it('maps color tokens into the tailwind namespace, once per token', () => {
    expect(css).toContain('  --color-background: var(--background);')
    expect(css).toContain('  --color-base-white: var(--base-white);')
    expect(css.match(/--color-background:/g)).toHaveLength(1)
  })

  it('renders base-token references as live vars', () => {
    expect(css).toContain('  --radius-lg: var(--radius);')
  })
})

describe('swiftui target', () => {
  const swift = find('swiftui').render(DOC).files[0]?.content ?? ''

  it('mirrors the document into nested enums with context namespaces', () => {
    expect(swift).toContain('enum Tokens {')
    expect(swift).toContain('enum Color {')
    expect(swift).toContain('enum Base {')
    expect(swift).toContain('static let white = SwiftUI.Color(red: 1.0, green: 1.0, blue: 1.0)')
    expect(swift).toContain('enum Theme {')
    expect(swift).toContain('enum Light {')
    expect(swift).toContain('static let background = SwiftUI.Color(red: 1.0, green: 1.0, blue: 1.0)')
  })

  it('resolves base references to identifiers', () => {
    expect(swift).toContain('static let radiusLg = Tokens.radius')
  })

  it('bakes the dark context', () => {
    const dark = swift.slice(swift.indexOf('enum Dark {'))
    expect(dark).toContain('static let background = SwiftUI.Color(red: 0.0, green: 0.0, blue: 0.0)')
  })
})

describe('kotlin target', () => {
  const kt = find('kotlin').render(DOC).files[0]?.content ?? ''

  it('mirrors the document into nested objects with fully qualified colors', () => {
    expect(kt).toContain('object Tokens {')
    expect(kt).toContain('object Color {')
    expect(kt).toContain('val white = androidx.compose.ui.graphics.Color(0xFFFFFFFF)')
    expect(kt).toContain('object Theme {')
    expect(kt).toContain('object Light {')
  })

  it('resolves base references to identifiers', () => {
    expect(kt).toContain('val radiusLg = Tokens.radius')
  })
})

describe('degradation', () => {
  it('renders documents without modifiers as plain literals with no warnings', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { s: { sources: [{ radius: { $type: 'dimension', $value: { value: 0.625, unit: 'rem' } } }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }]
    }
    const result = find('tailwind').render(doc)
    expect(result.warnings).toEqual([])
    expect(result.files[0]?.content).toContain('--radius: 0.625rem;')
    expect(result.files[0]?.content).not.toContain('@custom-variant')
  })

  it('warns on unresolvable references', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { s: { sources: [{ accent: { $type: 'color', $value: '{Color.missing.500}' } }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }]
    }
    const result = find('swiftui').render(doc)
    expect(result.warnings.some(w => w.includes('does not resolve'))).toBe(true)
  })

  it('renders an empty document as an empty artifact', () => {
    const doc: ResolverDocument = { version: '2025.10', resolutionOrder: [] }
    for (const name of ['tailwind', 'swiftui', 'kotlin']) {
      const result = find(name).render(doc)
      expect(result.files).toHaveLength(1)
      expect(result.warnings).toEqual([])
    }
  })
})

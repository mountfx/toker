import { describe, expect, it } from 'vitest'
import { construct, outputTargets, render, schemas, schemaTargets } from '../src/index'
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
  it('exposes json, tailwind, swiftui, kotlin and react-native', () => {
    expect(outputTargets.map(t => t.name)).toEqual(['json', 'tailwind', 'swiftui', 'kotlin', 'react-native'])
    expect(outputTargets.map(t => t.filename)).toEqual(['tokens.json', 'globals.css', 'Tokens.swift', 'Tokens.kt', 'tokens.ts'])
  })
})

describe('json target', () => {
  it('passes the resolver document through verbatim with the format stamp', () => {
    const result = find('json').render(DOC)
    const stamped = { $schema: 'https://www.designtokens.org/schemas/2025.10/resolver.json', ...DOC }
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

  it('uses flat shadcn-style names with live references into the palette', () => {
    expect(css).toContain('  --radius: 0.625rem;')
    // theme values reference the palette instead of hardcoding it — the
    // palette lives in @theme static under its tailwind-native name
    expect(css).toContain('  --background: var(--color-base-white);')
    expect(css).toContain('  --foreground: var(--color-base-black);')
  })

  it('emits declared units verbatim — rem scales, px hairlines do not', () => {
    expect(css).toContain('  --border: 1px;')
  })

  it('keeps semantic group names — only type-family and modifier namespaces strip', () => {
    // the spacing scale collapses to the multiplier (p-4 = calc(--spacing × 4) = 1rem)
    expect(css).toContain('  --spacing: 0.25rem;')
    // the palette lives in @theme static under its tailwind-native name
    expect(css).toContain('  --color-base-white: oklch(1 0 0);')
    expect(css).toContain('  --background: var(--color-base-white);')
  })

  it('bakes the dark context into .dark as references into the palette', () => {
    const dark = css.slice(css.lastIndexOf('.dark {'))
    expect(dark).toContain('  --background: var(--color-base-black);')
    expect(dark).toContain('  --foreground: var(--color-base-white);')
  })

  it('maps color tokens into the tailwind namespace, once per token', () => {
    // semantic colors lift via @theme inline; the palette itself IS a theme
    // variable (@theme static)
    expect(css).toContain('  --color-background: var(--background);')
    expect(css.match(/--color-background:/g)).toHaveLength(1)
  })

  it('renders base-token references as live vars', () => {
    expect(css).toContain('  --radius-lg: var(--radius);')
  })
})

describe('declared scales (profile §1.1)', () => {
  /**
   * Conformity by declaration: a scale role declared on ANY group gets the
   * target's idiom — the multiplier collapse, the @theme static membership,
   * the px interpretation — regardless of the group's name. Undeclared
   * groups stay 1:1.
   */
  const data = { schemes: { pink: ['#ff0000'] }, roles: { primary: 'pink' } }
  const gapSchema = (scales: Record<string, string>) => ({
    version: '2025.10',
    sets: { layout: { sources: [{ gap: { '0': { $type: 'number', $value: 0 }, '1': { $type: 'number', $value: 4 }, '2': { $type: 'number', $value: 8 } } }] } },
    resolutionOrder: [{ $ref: '#/sets/layout' }],
    $extensions: { 'dev.toker': { scales } }
  })

  it('a declared spacing scale collapses to the multiplier and joins @theme static', () => {
    const { document, issues } = construct(gapSchema({ 'layout.gap': 'spacing' }) as Record<string, unknown>, data)
    expect(issues).toEqual([])
    const css = outputTargets.find(t => t.name === 'tailwind')!.render(document).files[0]?.content ?? ''
    // the step names carry the multipliers — the declared scale collapses
    expect(css).toContain('@theme static {\n  --spacing: 4px;')
    expect(css).not.toContain('--gap-')
  })

  it('the same shape undeclared stays 1:1 (raw, unitless)', () => {
    const undeclared = gapSchema({})
    delete (undeclared.$extensions as Record<string, unknown>).scales
    const { document } = construct(undeclared as Record<string, unknown>, data)
    const css = outputTargets.find(t => t.name === 'tailwind')!.render(document).files[0]?.content ?? ''
    expect(css).toContain('  --gap-0: 0;')
    expect(css).toContain('  --gap-1: 4;')
  })

  it('rejects unknown roles, unresolved paths and undeclared sets at construct time', () => {
    const { issues } = construct(gapSchema({
      'layout.gap': 'container',
      'layout.missing': 'spacing',
      'nosuch.gap': 'spacing'
    }) as Record<string, unknown>, data)
    expect(issues.some(i => i.includes('unknown scale role'))).toBe(true)
    expect(issues.some(i => i.includes('does not resolve in set'))).toBe(true)
    expect(issues.some(i => i.includes('"nosuch" is not a declared set or modifier'))).toBe(true)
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
    // context values reference the palette instead of hardcoding it
    expect(swift).toContain('static let background = Tokens.Color.Base.white')
  })

  it('resolves base references to identifiers', () => {
    expect(swift).toContain('static let radiusLg = Tokens.radius')
  })

  it('bakes the dark context as references into the palette', () => {
    const dark = swift.slice(swift.indexOf('enum Dark {'))
    expect(dark).toContain('static let background = Tokens.Color.Base.black')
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

describe('two-axis documents (shadcn-scheme)', () => {
  const schemes = Object.fromEntries(['pink', 'blue'].map(n => [n, Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)]))
  const { document } = schemaTargets.find(t => t.name === 'shadcn-scheme')!.construct({
    schemes,
    roles: { primary: 'pink', neutral: 'blue', destructive: 'blue' }
  })

  it('css: every axis is a cascade layer — scheme classes override, theme classes switch', () => {
    const css = find('tailwind').render(document).files[0]?.content ?? ''
    const selectors = [...css.matchAll(/^(:root|\.[a-z0-9-]+) \{/gm)].map(m => m[1])
    expect(selectors).toEqual([':root', '.blue', '.dark'])
    // the scheme layer defines globally (default) and overrides per scheme …
    expect(css).toContain('  --primary-light: var(--color-pink-600);')
    expect(css).toContain('.blue {\n  --primary-light: var(--color-blue-600);')
    // … and the theme layer references the scheme layer, so switching the
    // scheme re-points every semantic token that flows through it
    expect(css).toContain('  --primary: var(--primary-light);')
    const dark = css.slice(css.lastIndexOf('.dark {'))
    expect(dark).toContain('  --primary: var(--primary-dark);')
  })

  it('swift: scheme-dependent tokens become axis functions; independent ones stay static', () => {
    const swift = find('swiftui').render(document).files[0]?.content ?? ''
    const light = swift.slice(swift.indexOf('enum Light {'), swift.indexOf('enum Dark {'))
    expect(light).toContain('static let background = Tokens.Color.Base.white')
    expect(light).toContain('static func primary(_ scheme: SchemeAxis = .pink) -> SwiftUI.Color { scheme.primaryLight }')
    const dark = swift.slice(swift.indexOf('enum Dark {'))
    expect(dark).toContain('static func primary(_ scheme: SchemeAxis = .pink) -> SwiftUI.Color { scheme.primaryDark }')
    // the selection enum resolves the reference per scheme
    expect(swift).toContain('enum SchemeAxis {')
    expect(swift).toContain('case .blue: return Tokens.Color.Blue._600')
  })

  it('kotlin mirrors the shape with pascal-case entries', () => {
    const kt = find('kotlin').render(document).files[0]?.content ?? ''
    expect(kt).toContain('fun primary(scheme: SchemeAxis = SchemeAxis.Pink): androidx.compose.ui.graphics.Color = scheme.primaryLight')
    expect(kt).toContain('SchemeAxis.Blue -> Tokens.Color.Blue._600')
  })
})

describe('three-axis documents (the resolution chain, reconstructed)', () => {
  /**
   * brand → season → mode: each layer references the one below it
   * (`mode.cta → {tint} → {accent} → palette`), so the dependency closure
   * gives cta BOTH upstream axes and the generated call chains them —
   * resolver §6 as code, in its totality.
   */
  const color = (components: [number, number, number]) => ({ $type: 'color', $value: { colorSpace: 'srgb', components } })
  const doc: ResolverDocument = {
    version: '2025.10',
    sets: { palette: { sources: [{ Color: { A: color([1, 0, 0]), B: color([0, 1, 0]) } }] } },
    modifiers: {
      brand: { contexts: { a: [{ accent: { $type: 'color', $value: '{Color.A}' } }], b: [{ accent: { $type: 'color', $value: '{Color.B}' } }] } },
      season: { contexts: { summer: [{ tint: { $type: 'color', $value: '{accent}' } }], winter: [{ tint: { $type: 'color', $value: '{accent}' } }] } },
      mode: { contexts: { light: [{ cta: { $type: 'color', $value: '{tint}' } }], dark: [{ cta: { $type: 'color', $value: '{tint}' } }] } }
    },
    resolutionOrder: [
      { $ref: '#/sets/palette' },
      { $ref: '#/modifiers/brand' },
      { $ref: '#/modifiers/season' },
      { $ref: '#/modifiers/mode' }
    ]
  }

  it('css: three cascade layers, composed without cartesian selectors', () => {
    const css = find('tailwind').render(doc).files[0]?.content ?? ''
    const selectors = [...css.matchAll(/^(:root|\.[a-z0-9-]+) \{/gm)].map(m => m[1])
    expect(selectors).toEqual([':root', '.b', '.winter', '.dark'])
    // the chain: --cta → var(--tint) → var(--accent) → the palette, which
    // lives in @theme static under its tailwind-native name
    expect(css).toContain('  --color-a: oklch(0.628 0.258 29.234);')
    expect(css).toContain('  --accent: var(--color-a);')
    expect(css).toContain('  --tint: var(--accent);')
    expect(css).toContain('  --cta: var(--tint);')
    const b = css.slice(css.indexOf('.b {'), css.indexOf('.winter {'))
    expect(b).toContain('  --accent: var(--color-b);')
  })

  it('swift: the call chain forwards its axis dependencies — season.tint(brand)', () => {
    const swift = find('swiftui').render(doc).files[0]?.content ?? ''
    // the middle layer takes the axis below it
    expect(swift).toContain('static func tint(_ brand: BrandAxis = .a) -> SwiftUI.Color { brand.accent }')
    // the top layer's dependency closure covers BOTH upstream axes, and the
    // body forwards season's own brand parameter down the chain
    expect(swift).toContain('static func cta(_ brand: BrandAxis = .a, _ season: SeasonAxis = .summer) -> SwiftUI.Color { season.tint(brand) }')
    // both selection enums exist; the leaf axis has no dependents and emits none
    expect(swift).toContain('enum BrandAxis {')
    expect(swift).toContain('enum SeasonAxis {')
    expect(swift).not.toContain('ModeAxis')
    // a dep-ful accessor is a function of the axes it depends on — a
    // computed property would reference its deps out of scope
    expect(swift).toContain('func tint(_ brand: BrandAxis = .a) -> SwiftUI.Color {')
    expect(swift).not.toContain('var tint:')
  })

  it('react-native: axis selection is a string union + per-case objects, the chain forwards', () => {
    const ts = find('react-native').render(doc).files[0]?.content ?? ''
    expect(ts).toContain("export type BrandAxis = 'a' | 'b'")
    expect(ts).toContain("export type SeasonAxis = 'summer' | 'winter'")
    // the per-case objects index by the selection; a dep-ful accessor is an
    // arrow function of the axes it depends on
    expect(ts).toContain('tint: (brand: BrandAxis = \'a\'): string => Brand[brand].accent,')
    expect(ts).toContain("cta: (brand: BrandAxis = 'a', season: SeasonAxis = 'summer'): string => Season[season].tint(brand),")
  })

  it('kotlin mirrors the chain', () => {
    const kt = find('kotlin').render(doc).files[0]?.content ?? ''
    expect(kt).toContain('fun tint(brand: BrandAxis = BrandAxis.A): androidx.compose.ui.graphics.Color = brand.accent')
    expect(kt).toContain('fun cta(brand: BrandAxis = BrandAxis.A, season: SeasonAxis = SeasonAxis.Summer): androidx.compose.ui.graphics.Color = season.tint(brand)')
  })
})

describe('composed §7.3 colors', () => {
  /**
   * A composed color (aliased components + alpha — what figma's composed
   * colors export as) keeps its color reference when the referenced color is
   * a base token — only the alpha resolves to a number. Unresolvable
   * references warn; targets skip what the walk could not resolve.
   */
  const doc: ResolverDocument = {
    version: '2025.10',
    sets: {
      palette: { sources: [{ Color: { pink: { '500': { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 0, 0] } } } } }] },
      opacity: { sources: [{ half: { $type: 'number', $value: 50 } }] }
    },
    modifiers: {
      theme: {
        contexts: {
          light: [
            {
              backdrop: { $type: 'color', $value: { colorSpace: 'srgb', components: { $ref: '#/Color/pink/500/$value/components' }, alpha: 0.5 } },
              wash: { $type: 'color', $value: { colorSpace: 'srgb', components: { $ref: '#/Color/pink/500/$value/components' }, alpha: { $ref: '#/half/$value' } } },
              broken: { $type: 'color', $value: { colorSpace: 'srgb', components: { $ref: '#/Color/missing/$value/components' }, alpha: 0.5 } }
            }
          ],
          dark: [{ backdrop: { $type: 'color', $value: { colorSpace: 'srgb', components: { $ref: '#/Color/pink/500/$value/components' }, alpha: 0.25 } } }]
        }
      }
    },
    resolutionOrder: [{ $ref: '#/sets/palette' }, { $ref: '#/sets/opacity' }, { $ref: '#/modifiers/theme' }]
  }

  it('tailwind renders reference + alpha (color-mix), the aliased alpha resolves to its percent', () => {
    const result = find('tailwind').render(doc)
    expect(result.files[0]?.content).toContain('--backdrop: color-mix(in oklab, var(--color-pink-500) 50%, transparent);')
    // an aliased alpha holds figma's percentage — 50 means 50%
    expect(result.files[0]?.content).toContain('--wash: color-mix(in oklab, var(--color-pink-500) 50%, transparent);')
    // the unresolvable reference warns — never NaN, never silent
    expect(result.warnings.some(w => w.includes('does not resolve'))).toBe(true)
  })

  it('swiftui renders the reference with .opacity() instead of deconstructing the color', () => {
    const result = find('swiftui').render(doc)
    const light = result.files[0]!.content.slice(result.files[0]!.content.indexOf('enum Light {'))
    expect(light).toContain('static let backdrop = Tokens.Color.Pink._500.opacity(0.5)')
    expect(light).toContain('static let wash = Tokens.Color.Pink._500.opacity(0.5)')
    expect(light).not.toContain('NaN')
  })

  it('kotlin renders the reference with .copy(alpha =) and the ARGB fallback only off-base', () => {
    const result = find('kotlin').render(doc)
    const light = result.files[0]!.content.slice(result.files[0]!.content.indexOf('object Light {'))
    expect(light).toContain('val backdrop = Tokens.Color.Pink._500.copy(alpha = 0.5f)')
    expect(light).not.toContain('NaN')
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

describe('native scale rendering (§4.3 — structure from the document, idiom from the declaration)', () => {
  const dim = (v: number, unit: 'px' | 'rem' = 'px') => ({ $type: 'dimension', $value: { value: v, unit } })
  const scaleDoc = (spacingSource: Record<string, unknown>, scales?: Record<string, string>): ResolverDocument => ({
    version: '2025.10',
    sets: { layout: { sources: [spacingSource] } },
    resolutionOrder: [{ $ref: '#/sets/layout' }],
    ...(scales !== undefined ? { $extensions: { 'dev.toker': { scales } } } : {})
  })

  it('declared scale: base-relative steps, alias reference, divergent step stays literal — root first regardless of authoring order', () => {
    // the steps are authored BEFORE the base (a figma round-trip can do this)
    const doc = scaleDoc({
      spacing: {
        '3': dim(13), // diverges from the × 4 pattern — must stay literal
        '2': dim(8),
        _1: { $type: 'dimension', $value: '{spacing.$root}' },
        $root: dim(4)
      }
    }, { 'layout.spacing': 'spacing' })
    const swift = find('swiftui').render(doc).files[0]?.content ?? ''
    const spacing = swift.slice(swift.indexOf('enum Spacing {'), swift.indexOf('}', swift.indexOf('enum Spacing {')))
    const rootAt = spacing.indexOf('static let root = 4.0')
    expect(rootAt).toBeGreaterThan(-1)
    // root precedes every step — kotlin's object initialization is order-sensitive
    expect(rootAt).toBeLessThan(spacing.indexOf('static let _2'))
    expect(spacing).toContain('static let _2 = Tokens.Spacing.root * 2')
    expect(spacing).toContain('static let _1 = Tokens.Spacing.root')
    // the drift gate: 13 is not a multiple of 4 — the literal is the truth
    expect(spacing).toContain('static let _3 = 13.0')
    // the sibling leaf is gone — the base lives inside the namespace
    expect(swift).not.toContain('static let spacing =')
    const kt = find('kotlin').render(doc).files[0]?.content ?? ''
    expect(kt).toContain('val _2 = Tokens.Spacing.root * 2')
    expect(kt).toContain('val _3 = 13.0f')
  })

  it('an undeclared $root group keeps the structure but renders literals — idiom needs the declaration', () => {
    const doc = scaleDoc({ spacing: { '2': dim(8), $root: dim(4) } })
    const swift = find('swiftui').render(doc).files[0]?.content ?? ''
    expect(swift).toContain('static let root = 4.0')
    expect(swift).toContain('static let _2 = 8.0')
  })

  it('shadcn schema: spacing derives, radius keeps its fractional factors as literals', () => {
    const schemes = Object.fromEntries(['pink', 'neutral'].map(n => [n, Array.from({ length: 11 }, (_, i) => '#' + (i + 1).toString(16).padStart(2, '0') + '4400')]))
    const { document } = schemaTargets.find(t => t.name === 'shadcn')!.construct({ schemes, roles: { primary: 'pink', neutral: 'neutral', destructive: 'pink' } })
    const swift = find('swiftui').render(document).files[0]?.content ?? ''
    expect(swift).toContain('static let _2 = Tokens.Spacing.root * 2')
    expect(swift).toContain('static let _64 = Tokens.Spacing.root * 64')
    // radius: 0.6/1.4/1.8 factors are not integers — literals, and the
    // exact-base step stays a live reference
    expect(swift).toContain('static let sm = 6.0')
    expect(swift).toContain('static let lg = Tokens.Radius.root')
    const kt = find('kotlin').render(document).files[0]?.content ?? ''
    expect(kt).toContain('val _2 = Tokens.Spacing.root * 2')
  })

  it('a context that redefines the scale factors against its own base', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {},
      modifiers: {
        density: {
          contexts: {
            compact: [{ spacing: { $root: dim(2), '2': dim(4), '4': dim(8) } }],
            regular: [{ spacing: { $root: dim(4), '2': dim(8), '4': dim(16) } }]
          }
        }
      },
      resolutionOrder: [{ $ref: '#/modifiers/density' }],
      $extensions: { 'dev.toker': { scales: { 'density.spacing': 'spacing' } } }
    }
    const swift = find('swiftui').render(doc).files[0]?.content ?? ''
    expect(swift).toContain('enum Compact {')
    expect(swift).toContain('static let _2 = Tokens.Density.Compact.Spacing.root * 2')
    expect(swift).toContain('static let _4 = Tokens.Density.Compact.Spacing.root * 4')
    expect(swift).toContain('static let _4 = Tokens.Density.Regular.Spacing.root * 4')
  })
})

describe('the namespaces and the manifests are the same functions', () => {
  const WHITE = { colorSpace: 'srgb', components: [1, 1, 1] }
  const doc: ResolverDocument = {
    version: '2025.10',
    sets: { s: { sources: [{ a: { $type: 'color', $value: WHITE } }] } },
    resolutionOrder: [{ $ref: '#/sets/s' }]
  }

  it('render.tailwind renders exactly as its manifest entry', () => {
    expect(render.tailwind(doc)).toEqual(outputTargets.find(t => t.name === 'tailwind')!.render(doc))
    expect(render.swiftui(doc)).toEqual(outputTargets.find(t => t.name === 'swiftui')!.render(doc))
    expect(render.kotlin(doc)).toEqual(outputTargets.find(t => t.name === 'kotlin')!.render(doc))
    expect(render.json(doc)).toEqual(outputTargets.find(t => t.name === 'json')!.render(doc))
  })

  it('schemas.shadcn constructs exactly as its manifest entry', () => {
    const data = { schemes: { pink: Array(11).fill('#fcf6ff') }, roles: { primary: 'pink', neutral: 'pink', destructive: 'pink' } }
    expect(schemas.shadcn(data)).toEqual(schemaTargets.find(t => t.name === 'shadcn')!.construct(data))
    expect(schemas.radix(data)).toEqual(schemaTargets.find(t => t.name === 'radix')!.construct(data))
    // the full set — every namespace member has a manifest entry and vice versa
    expect(Object.keys(schemas).sort()).toEqual(['chakra', 'nuxtUi', 'radix', 'shadcn', 'shadcnScheme'])
    expect(Object.keys(render).sort()).toEqual(['json', 'kotlin', 'reactNative', 'swiftui', 'tailwind'])
  })
})

describe('react-native target', () => {
  it('theme contexts become plain objects with live identifier references — no cascade, so getters carry the chain', () => {
    const ts = find('react-native').render(DOC).files[0]?.content ?? ''
    expect(ts).toContain('export const Tokens = {')
    // the light theme references the palette — the reference survives as
    // an identifier chain, lazy because the object literal cannot read
    // its own members during initialization
    expect(ts).toContain('get background() { return Tokens.Color.Base.white }')
    expect(ts).not.toContain('var(')
  })

  it('declared scales derive through getters; the zero step and fractional factors stay literal', () => {
    const dim = (v: number) => ({ $type: 'dimension', $value: { value: v, unit: 'px' } })
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { layout: { sources: [{ gap: { $root: dim(4), 4: dim(16), 2: dim(9) } }] } },
      resolutionOrder: [{ $ref: '#/sets/layout' }],
      $extensions: { 'dev.toker': { scales: { 'layout.gap': 'spacing' } } }
    }
    const ts = find('react-native').render(doc).files[0]?.content ?? ''
    expect(ts).toContain('root: 4,')
    expect(ts).toContain('get _4() { return this.root * 4 },')
    // the drift gate: 9 is not a multiple of 4 — the literal is the truth
    expect(ts).toContain('_2: 9,')
  })

  it('colors render as RN-parseable strings; composed colors keep their reference via withAlpha', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: {
        s: {
          sources: [{
            base: { $type: 'color', $value: '#0b57d0' },
            wash: { $type: 'color', $value: { colorSpace: 'srgb', components: { $ref: '#/base/$value/components' }, alpha: 0.05 } },
            soft: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5 } }
          }]
        }
      },
      resolutionOrder: [{ $ref: '#/sets/s' }]
    }
    const ts = find('react-native').render(doc).files[0]?.content ?? ''
    expect(ts).toContain('base: "#0b57d0"')
    // the composed color keeps its reference — lazy, because the object
    // literal cannot read its own members during initialization — and the
    // helper is emitted because the file uses it
    expect(ts).toContain('get wash() { return withAlpha(Tokens.base, 0.05) },')
    expect(ts).toContain('function withAlpha(hex: string, alpha: number): string {')
    // a literal color with alpha renders as an rgba() string RN parses
    expect(ts).toContain('"rgba(255, 0, 0, 0.5)"')
  })

  it('fontWeight renders in the string form react-native expects', () => {
    const doc: ResolverDocument = {
      version: '2025.10',
      sets: { s: { sources: [{ weight: { $type: 'fontWeight', $value: 400 } }] } },
      resolutionOrder: [{ $ref: '#/sets/s' }]
    }
    const ts = find('react-native').render(doc).files[0]?.content ?? ''
    expect(ts).toContain("weight: '400'")
  })
})

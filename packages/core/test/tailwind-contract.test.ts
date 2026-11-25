import { describe, expect, it } from 'vitest'
import { outputTargets, schemaTargets } from '../src/index'

/**
 * The shadcn × tailwind registry-compatibility contract.
 *
 * shadcn/ui registry components are copy-pasteable HTML whose utility classes
 * (`bg-primary`, `rounded-md`, `font-sans`, …) resolve through theme
 * variables. The (shadcn schema × tailwind target) pair is a tested
 * contract: every variable the ecosystem consumes must exist, every semantic
 * color must be lifted into the `--color-*` utility namespace, and the dark
 * variant must be wired. This is the tailwind-side analogue of the DTCG
 * conformance gate — it pins the naming convention that the schema encodes
 * and the target renders.
 *
 * Known boundary: the shadcn schema intentionally does not define the
 * `chart-1…5` and `sidebar*` tokens of the shadcn/ui template (chart and
 * sidebar components are optional registry parts). Registry components that
 * need them fall back to tailwind's defaults until the schema declares them.
 */

const SEMANTIC = [
  'background', 'foreground',
  'card', 'card-foreground',
  'popover', 'popover-foreground',
  'primary', 'primary-foreground',
  'secondary', 'secondary-foreground',
  'muted', 'muted-foreground',
  'accent', 'accent-foreground',
  'destructive', 'destructive-foreground',
  'border', 'input', 'ring'
]

const RADII = ['radius', 'radius-sm', 'radius-md', 'radius-lg', 'radius-xl', 'radius-2xl', 'radius-3xl', 'radius-4xl']

/** extracts a top-level `{ … }` block by selector */
function block(css: string, selector: string): string {
  const opener = `${selector} {`
  const start = css.indexOf(opener)
  if (start === -1) return ''
  let depth = 0
  for (let i = start + opener.length - 1; i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}') {
      depth--
      if (depth === 0) return css.slice(start, i + 1)
    }
  }
  return ''
}

function declarations(block_: string): Set<string> {
  return new Set([...block_.matchAll(/(--[\w-]+):/g)].map(m => m[1]))
}

function renderShadcnTailwind(target: 'shadcn' | 'shadcn-scheme'): string {
  const schemes = Object.fromEntries(
    ['pink', 'neutral'].map(n => [n, Array.from({ length: 11 }, (_, i) => `#${(i + 1).toString(16).padStart(2, '0')}4400`)])
  )
  const { document, issues } = schemaTargets.find(t => t.name === target)!.construct({
    schemes,
    roles: { primary: 'pink', neutral: 'neutral', destructive: 'red' }
  })
  expect(issues).toEqual([])
  return outputTargets.find(t => t.name === 'tailwind')!.render(document).files[0]!.content
}

describe('registry compatibility: shadcn schema × tailwind target', () => {
  for (const target of ['shadcn', 'shadcn-scheme'] as const) {
    describe(target, () => {
      const css = renderShadcnTailwind(target)
      const root = declarations(block(css, ':root'))
      const dark = declarations(block(css, '.dark'))
      const themeStatic = declarations(block(css, '@theme static'))
      const themeInline = block(css, '@theme inline')

      it(':root defines every semantic variable the registry consumes', () => {
        for (const name of SEMANTIC) {
          expect(root.has(`--${name}`), `:root --${name}`).toBe(true)
        }
      })

      it('@theme static defines the utility-scale variables (radius scale, spacing, fonts)', () => {
        // the whole declared radius scale — base and derived steps — is
        // theme-connected (global, not context-overridden)
        for (const name of RADII) {
          expect(themeStatic.has(`--${name}`), `@theme static --${name}`).toBe(true)
        }
        expect(themeStatic.has('--spacing'), '@theme static --spacing (the tailwind spacing multiplier)').toBe(true)
        expect(themeStatic.has('--font-sans'), '@theme static --font-sans').toBe(true)
        // lengths: figma numbers are px (§5.2) — the utilities must be valid css
        expect(themeStatic.has('--radius-none'), '@theme static --radius-none').toBe(true)
      })

      it('.dark overrides the semantic set', () => {
        // the shadcn-scheme schema places primary-foreground in the scheme
        // layer (the brand foreground does not vary by mode in this design),
        // so the theme layer owns one fewer variable there
        const overrides = target === 'shadcn' ? SEMANTIC : SEMANTIC.filter(n => n !== 'primary-foreground')
        for (const name of overrides) {
          expect(dark.has(`--${name}`), `.dark --${name}`).toBe(true)
        }
      })

      it('@theme inline lifts every semantic color into the utility namespace', () => {
        for (const name of SEMANTIC) {
          expect(themeInline).toContain(`--color-${name}: var(--${name});`)
        }
      })

      it('the dark variant is wired', () => {
        expect(css).toContain('@custom-variant dark (&:is(.dark *));')
        expect(css).toContain('.dark {')
      })
    })
  }
})

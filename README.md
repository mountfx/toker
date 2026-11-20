# token-schema

Design tokens as a program: a target-agnostic schema that knows about variant dimensions,
derivations and data-driven families — materialized into Figma, rendered into CSS, SwiftUI and
Kotlin, and exchanged as a W3C DTCG-compatible JSON tree.

## The two artifacts

| Artifact | Role |
| --- | --- |
| **schema** (`packages/core/schema/*.schema.json`) | the authoring artifact — a "token-schema profile" of the W3C DTCG format: DTCG tokens/groups/values plus `$variants`, `$dimensions`, `$family` and root `version`/`name`/`roles` |
| **tree** (`tokens.json`) | the interchange artifact — **DTCG-exact**: tokens, groups, typed values, `{dot.path}` aliases, and provenance in the sanctioned `$extensions` payload |

The full normative specification lives in [`docs/format.md`](docs/format.md).

```jsonc
// schema — derivation and a light/dark variant
{
  "version": 2, "name": "shadcn", "roles": ["primary", "neutral"],
  "Layout": {
    "radius":    { "$type": "dimension", "$value": { "value": 10, "unit": "px" } },
    "radius-sm": { "$type": "dimension", "$value": "{Layout.radius} * 0.6" }   // math expression
  },
  "Theme": {
    "background": { "$type": "color", "$variants": { "theme": {
      "light": { "$value": "{Color.base.white}" },
      "dark":  { "$value": "{Color.{neutral}.950}" } } } }                      // {role} → project data
  }
}
```

```jsonc
// tree — the materialized, exchangeable form
{
  "Layout": {
    "$extensions": { "dev.token-schema": { "modes": ["Default"] } },
    "radius":    { "$type": "dimension", "$value": { "value": 10, "unit": "px" } },
    "radius-sm": { "$type": "dimension", "$value": { "value": 6, "unit": "px" },
                   "$extensions": { "dev.token-schema": { "formula": "{Layout.radius} * 0.6" } } }
  }
}
```

## Architecture

| Package | Responsibility |
| --- | --- |
| `@token-schema/core` | the format: schema types + zod validation, the construct (materializes schema + data into a DTCG tree), the **schema-target registry** (shadcn, shadcn-scheme, nuxt-ui, chakra, radix) and the **output-target registry** (json, tailwind, swiftui, kotlin) |
| `@token-schema/figma-plugin` | **all** knowledge of figma's own structure — reads local variable collections into the tree and rebuilds them from it; writes and reads derivation provenance through the `token-schema:` description convention |

### The language (summary — see docs/format.md)

- **Values**: DTCG types (`color` object form, `dimension` with px/rem units, `number`,
  `fontFamily`, `fontWeight`) plus the profile's `string`/`boolean` (Figma requires them).
- **References**: `{dot.path}` aliases; placeholders resolve `{role}` through project data, and
  `{scheme}`/`{role}` inside data contexts.
- **Dimensions**: scopes declare ordered axes (`$dimensions`); the first axis becomes Figma's mode
  axis and CSS's cascade (`:root` / `.dark`), the rest become name suffixes; Swift/Kotlin nest all
  axes as namespaces. Tokens vary via `$variants` (per-value maps) or stay **parameterized** —
  instantiated once per axis value with `{axis}` placeholders.
- **Families**: data-driven groups — palette form (`steps`, `alphaSteps`, per-scheme `variants`)
  and token-set form (chakra's per-role families).
- **Derivations**: math expressions on dimension/number values (expr-eval) and color ops
  (`$mix`, `$darken`, `$lighten`, `$alpha` — OKLab/OKLCH semantics). The construct evaluates them
  to literals and records the formula; targets re-express it (`calc()`, computed properties,
  `color-mix()`, Compose `lerp`).

### Figma is a self-describing target

Figma's limitations (one mode axis, literal values only) are handled by the materializer, not the
schema: scopes split into modes + suffix names, derivations become literals — with the formula
recorded in the variable's `description` under the `token-schema:` prefix. Export therefore needs
**no schema**: provenance in the descriptions restores formulas and axis contexts. Users editing
values in Figma win; a derived literal that drifted from its formula yields a render-time warning
(edit the base token). Variables a user added without provenance render as literals.

## Schema targets (Generate)

`core/src/targets.ts` registers the contracts; the plugin's Generate section drives them: paste
color schemes, bind roles, the target's `construct` materializes the tree and imports it with a
wipe-and-rebuild.

| Target | Roles | Notes |
| --- | --- | --- |
| `shadcn` | primary, neutral, destructive | 19 semantic tokens, scheme palettes, **derived radius scale** (`radius-sm = radius × 0.6`, … shadcn's own multipliers) |
| `shadcn-scheme` | primary, neutral, destructive | adds a Scheme layer: the five scheme-switching token groups vary on the scheme axis (the designer switches per frame); Mode switches light/dark across both layers |
| `nuxt-ui` | primary, secondary, success, info, warning, error, neutral | the seven semantic roles, bg/text/border families, `--ui-radius` etc. |
| `chakra` | gray, red, … + error/warning/success/info (10 color roles optional) | the role family generates one token set per bound role — user-added roles included |
| `radix` | accent, gray | 12 steps + hand-tuned `a1…a12` alpha steps, separate light/dark palettes per scheme |

Required roles (referenced by plain tokens) must be bound; optional roles generate their families
when mapped, and skip silently otherwise. Everything unresolvable aborts with issues — broken
trees are never imported.

## Output targets (Export)

`core/src/output/` renders a tree into platform code — **no schema required**:

| Target | File | Shape |
| --- | --- | --- |
| `json` | `tokens.json` | the DTCG tree verbatim |
| `tailwind` | `globals.css` | shadcn/ui-style globals.css: flat variable names (`Mode/Background` → `--background`), oklch colors, `:root`/`.dark`, `@theme inline`, `@custom-variant dark` |
| `swiftui` | `Tokens.swift` | nested `enum`s, `static let` values, computed `static var` for derivations, generated OKLab helpers for color ops |
| `kotlin` | `Tokens.kt` | nested `object`s, `val`s, `get() =` derivations, Compose `Color` fully qualified, generated OKLab helpers + lerp |

Naming: tailwind kebab-cases (`Color/Primary/500` → `--color-primary-500`, collisions fall back
with warnings); swift/kotlin mirror the tree into PascalCase namespaces with camelCase leaves.
Dimension units flow into CSS (px → rem, ÷16, tailwind-aligned). Everything unrepresentable is
dropped with a warning, never silently.

## Figma plugin (export + import)

1. Build: `pnpm --filter @token-schema/figma-plugin build`
2. Figma: *Plugins → Development → Import plugin from manifest…* → `packages/figma-plugin/manifest.json`
3. **Export tokens** — reads every local variable collection; pick a target (`json`, `tailwind`,
   `swiftui`, `kotlin`) and download the rendered file
4. **Import variables** — select a `tokens.json` and the plugin reconstructs the variables:
   collections and modes are created, variables with the types the tree declares, aliases wired as
   variable references, `alpha` overrides as native composed colors (falling back to plain aliases
   on older Figma runtimes), and provenance written into description fields

Import **replaces everything**: every local variable collection is deleted first, then rebuilt.
Per-mode values come from mode-map groups; types come from the tree's explicit `$type`s.

### Figma mapping rules

- collection ↔ tree top-level group; variable name `a/b` ↔ nested groups
- `VARIABLE_ALIAS` ↔ `{dot.path}` alias strings (figma's `/` ↔ the tree's `.`)
- composed colors (alias + opacity) ↔ `$extensions.alpha` — figma's percentage opacity maps to the
  0–1 fraction; an aliased opacity stays a `{alias}` reference
- literal color + aliased opacity (figma's own constraint) → the reference is resolved and baked
  into the color's `alpha`
- figma names containing `{ } . $` cannot round-trip (DTCG name restrictions) — warned

### Known boundary

Opacity set on a referenced token in Figma's variables-table UI is not persisted to variable
values — the `VariableAlias` type is a bare pointer. Alpha survives export only when baked into
the variable value (`VariableComposedColor` or an RGBA literal).

## Development

```
pnpm install
pnpm -r build     # tsup (core) + esbuild (plugin)
pnpm -r test      # vitest in both packages
```

The spec (`docs/format.md`) is normative: when the code and the spec disagree, one of them is a
bug — fix both together.

# Toker

Design tokens as a program. A target-agnostic **schema** — a DTCG resolver document with data
placeholders — materializes into a fully resolved **resolver document** (the interchange), which
renders into Tailwind CSS, SwiftUI and Kotlin, and round-trips through figma as
collections/modes/variables via **Toker Studio**.

Built on the [DTCG 2025.10](https://www.designtokens.org/tr/2025.10/format/) Format and Resolver
Candidate Recommendations — the interchange is a DTCG resolver document, not an invented format.

## The pipeline

```
schema (authoring)                DTCG resolver document + data placeholders + dev.toker profile
   │  construct(schema, data)     the interpreter: palette fill, context expansion,
   ▼                              role binding, family generation, baking
resolver document (interchange)   concrete values everywhere, aliases intact — tokens.json
   │
   ├─ resolve(document, input)    DTCG resolver §6 — one flat token structure per input
   ├─► targets:  globals.css · Tokens.swift · Tokens.kt · tokens.json (verbatim)
   └─► Toker Studio: figma collections ↔ modes ↔ variables (pure plan, wipe-and-rebuild)
```

## Architecture

| Package | Responsibility |
| --- | --- |
| `@toker/core` | the format: resolver-document types + structural validation, the construct, `resolve()` (DTCG §6), the **schema-target registry** (5 authoring contracts) and the **output-target registry** (json, tailwind, swiftui, kotlin), color/OKLab ops, unit policy |
| `@toker/studio` | **all** figma knowledge — reads local variable collections into a resolver document and rebuilds them from one; provenance round-trips through the `toker:` description convention |

The normative specification lives in [`docs/format.md`](docs/format.md). Agent-facing principles
and invariants: [`AGENTS.md`](AGENTS.md).

## Schema targets (Generate)

`@toker/core` registers the contracts; Toker Studio's Generate section drives them: paste color
schemes, bind roles, the target's `construct` materializes the document and imports it with a
wipe-and-rebuild.

| Target | Roles | Notes |
| --- | --- | --- |
| `shadcn` | primary, neutral, destructive | 19 semantic tokens, scheme palettes, derived radius scale (`radius-sm = radius × 0.6`…) |
| `shadcn-scheme` | primary, neutral, destructive | adds a scheme modifier whose contexts switch the palette per frame |
| `nuxt-ui` | primary, secondary, success, info, warning, error, neutral | the seven semantic roles, bg/text/border families |
| `chakra` | gray, red, … + error/warning/success/info | role families generate one token group per bound role — user-added roles included |
| `radix` | accent, gray | 12 steps + hand-tuned `a1…a12` alpha steps, separate light/dark palettes per scheme |

Required roles must be bound; optional roles generate their families when mapped and skip
silently otherwise. Everything unresolvable aborts with issues — broken documents are never
imported.

## Output targets (Export)

| Target | File | Shape |
| --- | --- | --- |
| `json` | `tokens.json` | the resolver document verbatim + `$schema` stamp |
| `tailwind` | `globals.css` | shadcn-style: flat names, oklch colors, `:root`/`.dark`, `@theme static` (declared scales + namespace tokens; an arithmetic spacing scale collapses to the `--spacing` multiplier), `@theme inline`, `@custom-variant dark`; every modifier renders as a cascade layer (default context at `:root`, others as class blocks), references stay live `var()`, composed colors render as `color-mix(in oklab, …)` |
| `swiftui` | `Tokens.swift` | nested `enum`s; references stay live (cross-layer ones become axis functions — `primary(_ scheme: SchemeAxis = .pink)`), composed colors render as reference + `.opacity()`; `rem` → px |
| `kotlin` | `Tokens.kt` | nested `object`s, `val`s, Compose `Color` fully qualified; `rem` → px |
| `react-native` | `tokens.ts` | nested `export const` objects (dp numbers, RN color strings), axis selection as string-literal unions + per-case objects, scale derivations as getters, composed colors via a generated `withAlpha`; `rem` → px |

Units: the schema declares `rem` for scalable lengths and `px` for hairlines; CSS emits units
verbatim, figma and native convert rem→px via the one shared constant (`PX_PER_REM = 16`).

## Toker Studio (figma plugin)

1. Build: `pnpm --filter @toker/studio build`
2. Figma: *Plugins → Development → Import plugin from manifest…* → `packages/figma-plugin/manifest.json`
3. **Export tokens** — reads every local variable collection; pick a target and download the rendered file
4. **Import variables** — select a resolver document (`tokens.json`): collections and modes are
   created from the document's sets/modifiers, aliases wired through the flat-path index,
   composed colors as alias + alpha, provenance written under the `toker:` description prefix

Import **replaces everything** (wipe-and-rebuild). Figma's limitations — one mode axis, literal
values, no collection descriptions — are handled at the boundary, warned, never silent. See
`docs/format.md` §5 for the full mapping rules.

## Development

```
pnpm install
pnpm -r build     # tsup (core) + esbuild (studio)
pnpm -r test      # vitest in both packages — includes the DTCG conformance gate
```

Conformance: the official DTCG `format.json` schema and the test-suite (format and resolver
suites) are vendored (`packages/core/vendor/dtcg/`, commit pinned) so every constructed document
and the resolver validator are gated against the real spec offline.

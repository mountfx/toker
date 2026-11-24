# Toker format — normative specification

Status: **normative** for `@toker/core` 0.x. When the code and this spec disagree, one of them is
a bug — fix both together.

Toker implements the **DTCG 2025.10** Candidate Recommendations:

- **Format** — <https://www.designtokens.org/tr/2025.10/format/> (token trees, value types,
  `$value`/`$type`/`$extensions`, aliases)
- **Resolver** — <https://www.designtokens.org/tr/2025.10/resolver/> (sets, modifiers, contexts,
  `resolutionOrder`, §6 resolution)

Everything not defined there is a **documented deviation** in this spec — Toker invents no
vocabulary that DTCG provides, and keeps figma concerns out of the interchange entirely.

---

## 0. The pipeline

```
schema (authoring)                a DTCG resolver document with data placeholders
   │  construct(schema, data)
   ▼
resolver document (interchange)   concrete values everywhere, aliases intact
   │  resolve(document, input)    DTCG resolver §6
   ▼
flat tokens (one context)         ──► targets: json, tailwind, swiftui, kotlin
   │                              ──► Toker Studio: figma collections/modes/variables
   ▼
```

The interchange **is** a DTCG resolver document. There is no intermediate invented format, no
figma-shaped tree.

## 1. The schema (authoring artifact)

A resolver document whose token sources may carry **data placeholders**. Root shape:

```jsonc
{
  "version": "2025.10",
  "name": "shadcn",
  "description": "…",
  "sets":       { "palette": { "sources": [ … ] }, "layout": { "sources": [ … ] } },
  "modifiers":  { "theme": { "contexts": { "light": [ … ], "dark": [ … ] } } },
  "resolutionOrder": [ { "$ref": "#/sets/palette" }, { "$ref": "#/modifiers/theme" } ],
  "$extensions": { "dev.toker": { … } }        // the Toker profile
}
```

### 1.1 The profile (`$extensions["dev.toker"]`)

Vendor extensions ride the sanctioned `$extensions` vendor-key channel (format §5.2.3). The
profile declares:

| Key | Meaning |
| --- | --- |
| `roles?: string[]` | the role names the schema's `{role}` placeholders and family templates use |
| `palette?: { steps, alphaSteps?, variants? }` | palette generation: the scale steps (e.g. radix `1–12` + `a1–a12`), optional per-variant palettes (`["light","dark"]`) |
| `families?: [{ axis, tokens }]` | data-driven family templates (chakra's per-role groups) — `tokens[name][variant].$value` may contain `{scheme}` |

### 1.2 Value types

DTCG types plus two documented profile types:

| Type | Value form |
| --- | --- |
| `color` | the DTCG object form; authors MAY write a 6/8-digit hex string, which the construct normalizes |
| `dimension` | `{ value, unit }` — `unit` is `px` or `rem` (the spec's closed enum) |
| `number`, `fontFamily`, `fontWeight` | DTCG forms |
| `string`, `boolean` *(profile)* | figma's variable model requires them; not (yet) DTCG types — the documented deviation the conformance gate allows |

### 1.3 Names

Token and group names MUST NOT begin with `$` and MUST NOT contain `{`, `}` or `.`. Reserved
`$`-properties: `$value`, `$type`, `$description`, `$extensions`. An object with `$value` is a
**token**; without one, a **group**.

### 1.4 Placeholders (resolved by the construct, never by targets)

| Placeholder | Where | Resolves to |
| --- | --- | --- |
| `{scheme}` in a **context key** | `modifiers.*.contexts` | one context per key of the project's `schemes` data |
| `{scheme}` in a **source** | `$value` strings and keys under such a context | the bound scheme name for that context |
| `{role}` | `$value` strings anywhere | the scheme the project data binds the role to |
| `{scheme}` in family templates | `families[].tokens` | the role's bound scheme |

Aliases (`{Color.base.white}`, `{radius}`) are NOT placeholders — the construct leaves them
intact; resolution happens per input at §3.

### 1.5 Derivations (baked, never carried)

- **Math**: a `$value` string mixing `{refs}` and operators (expr-eval grammar) — `{radius} * 0.6`.
  Units infer from the referenced token. Evaluated to a literal at construct time.
- **Color ops**: a `$value` object with `$op` — `mix` (a, b, t), `darken`/`lighten` (color,
  amount), `alpha` (color, amount). OKLab/OKLCH semantics; evaluated to a literal color.
- **Unresolvable derivations produce construct issues** — a broken document is never produced
  silently.

### 1.6 Units policy

The DTCG dimension type has exactly two units. The spec equates `px` with dp/pt ("idealized
pixel") and defines `rem` as "multiple of system's default font size" — deliberately without a
normative px factor.

- **Schemas declare the semantically correct unit per token**: scalable lengths (radii, spacing,
  typography) author in `rem`; hairlines (`border-width`) stay in `px`.
- **CSS emits the declared unit verbatim** — no conversion at the CSS boundary.
- **Figma and native code convert rem → px at their boundary.** The factor is the browser-default
  convention, `PX_PER_REM = 16` in `@toker/core/src/units.ts` — the only place in the codebase
  where rem and px meet.
- Untyped numbers are unitless quantities and pass through unconverted everywhere.

## 2. The construct

`construct(schema, data)` with `data = { schemes, roles }`:

1. **Palette fill** — for each data scheme, generate `{scheme}` (or `{scheme}-{variant}`) token
   groups from the profile's `steps`/`alphaSteps`; static sources declared in the schema survive
   (generated groups append as later sources — later wins in merges).
2. **Context expansion** — context keys matching `{axis}` expand to one context per data value,
   with `{axis}` placeholders bound inside their sources.
3. **Role binding** — `{role}` placeholders resolve against `data.roles`; unknown roles issue.
4. **Family generation** — per profile `families`, one token group per bound role, generated into
   the theme modifier's contexts (variant `light`/`dark` selects the context).
5. **Derivation baking** — math expressions and color ops evaluate to literals document-wide.
6. Palette-shortness, unknown placeholders, and failed evaluations all produce **issues**; the
   caller must not import a document with issues.

Output: a resolver document with concrete values everywhere. Input is never mutated
(`deepClone` boundary).

## 3. The interchange — resolution

The interchange is the resolver document of the DTCG 2025.10 Resolver CR.

### 3.1 Structural validation

`validateResolverDocument(v)` checks document-level invariants (the official format schema covers
token trees, not resolver documents): version, non-empty `sources` arrays, at least one context
per modifier, declared defaults, and every `resolutionOrder` `$ref` resolving to a declared
set/modifier.

### 3.2 `resolve(document, input)` (resolver §6)

1. **Input validation** — unknown modifiers, invalid contexts, missing modifiers without
   defaults → warnings.
2. **Ordering** — walk `resolutionOrder`; sets flatten in order, each modifier contributes its
   selected context's sources. Later sources win per key (deep merge; `$`-keys pass through).
3. **Alias resolution** — `{dot.path}` strings resolve **deeply** against the flat structure:
   a path segment walk ending at a token object yields that token's `$value`; chains follow;
   cycles warn. `$value` is the only `$`-key that carries aliases.
4. **Purity** — `resolve` never mutates its input (the flat structure is cloned from sources).

### 3.3 Reference forms

| Form | Meaning | Resolved when |
| --- | --- | --- |
| `{dot.path}` string | alias to a token's value | by `resolve` per input |
| `components: { $ref: "#/a/b/$value/components" }` | composed color, property-level (format §7.3) | read-side by Toker Studio; targets treat as a value shape |
| `alpha: { $ref: "#/a/b/$value" }` | aliased opacity — the referenced token holds figma's percentage (50 = 50%) | same |

## 4. Targets

`outputTargets.render(document)` — no schema, no data required at render time. Everything
unrepresentable is **dropped with a warning, never silently**.

### 4.1 json

The document verbatim plus a `$schema` stamp pointing at the official DTCG format schema URL.

### 4.2 tailwind (`globals.css`)

Shadcn/ui-idiomatic (tailwind v4):

- **Base** (sets + earlier modifiers at their default context) → `:root`, with set-sourced alias
  values kept as **live `var()` references** (`--radius-lg: var(--radius)`).
- **Primary axis** (the last modifier in `resolutionOrder`) → its first context continues
  `:root`, every other context becomes a `.{kebab}` class (`.dark`), values **baked**
  (`--background: oklch(1 0 0)`).
- `@theme inline` maps each color token once (`--color-background: var(--background)`).
- `@custom-variant dark (&:is(.dark *))` when any non-default context exists.
- **Naming**: the leading namespace strips only when it carries no semantic weight — the modifier
  prefix on context tokens (`Theme.background` → `--background`) and type-family roots on base
  tokens (`Color.pink.500` → `--pink-500`). Semantic groups keep their names (`spacing.4` →
  `--spacing-4`); collisions fall back to suffixed names, warned.
- **Units verbatim** per §1.6 (`--border: 1px`, `--radius: 0.625rem`).

### 4.3 swiftui (`Tokens.swift`) / kotlin (`Tokens.kt`)

- Base tokens nest into namespaces by path (`Tokens.Color.Pink._50`); the primary modifier nests
  modifier → context → tokens (`Tokens.Theme.Light.background`).
- Values bake; set-sourced aliases emit **identifier references** (`Tokens.radius`); everything
  else renders as literals.
- `rem` converts to its px equivalent (§1.6) — the spec's own px ≡ dp/pt equation.
- Naming: PascalCase namespaces, camelCase leaves, digit-leading segments get a `_` prefix,
  keywords backtick-escaped (swift) / escaped (kotlin), collisions get numeric suffixes — all
  warned.

## 5. The figma boundary (Toker Studio)

Figma's model has one mode axis per collection, literal values only, and no unit concept. The
DTCG resolver spec does not model figma modes — **Toker Studio derives collections and modes from
the document's structure** (a documented design decision, plugin code, not interchange):

### 5.1 Import (document → figma)

| Document | Figma |
| --- | --- |
| set | collection, single `Default` mode |
| modifier | collection whose modes are the modifier's context names |
| set source path `a/b/c` | variable name `a/b/c` (the **flat semantic path**) |
| `{dot.path}` alias | resolved through a flat-path index → figma alias to (collection, variable); unresolved aliases warn and stay as paths |
| composed color `{$ref, alpha}` | alias + alpha override; an aliased alpha resolves through the same index |
| dimension `rem` | px number (`×PX_PER_REM`); `px` verbatim |
| `$type` | figma var type (`color`→COLOR, `dimension`/`number`→FLOAT, `boolean`→BOOLEAN, else STRING); unrepresentable composite `$type`s warn |
| set/modifier `description` | **dropped with a warning** — figma has no `VariableCollection.description` |
| token `$description` | kept; provenance rides the same description under the **`toker:` prefix** (e.g. `toker: {"alpha":"X/Y"}\nuser note`) |

Import **replaces everything**: every local variable collection is deleted first, then rebuilt
(wipe-and-rebuild).

### 5.2 Export (figma → document)

| Figma | Document |
| --- | --- |
| collection with one mode | set with inline tokens |
| collection with multiple modes | modifier, contexts keyed by mode names |
| `VARIABLE_ALIAS` | `{dot.path}` alias string (figma `/` ↔ the document's `.`) |
| composed color (alias + opacity) | DTCG §7.3 property-level reference: `components: {$ref}` + `alpha` (JSON Pointer, `/` separators) |
| literal color + aliased opacity | the reference resolves and bakes into `alpha` (figma's own constraint) |
| dimension FLOAT | `number` — dimension-ness and its unit are not recoverable from figma; schemas re-declare on import |
| names containing `.` | warned — dots are the alias path separator, they cannot round-trip |

### 5.3 Known figma boundary

Opacity set on a *referenced* token in figma's variables-table UI does not persist —
`VariableAlias` is a bare pointer. Alpha survives the round-trip only when baked into the value
(`VariableComposedColor` or an RGBA literal).

## 6. Conformance

- **Vendored official materials** (`packages/core/vendor/dtcg/`, commit pinned in its README):
  the official bundled `format.json` schema and the 2025.10 test-suite fixtures.
- **Gate 1** — every token tree inside every constructed document (every set source, every
  modifier context source) validates against the official `format.json`. The only permissible
  failures are the documented profile deviations (§1.2 `string`/`boolean`).
- **Gate 2** — the vendored schema itself behaves on the fixtures: positives validate, negatives
  fail (semantic rules the schema cannot structurally express are tracked upstream and skipped
  explicitly).
- **Gate 3** (Toker Studio tests) — every fixture classifies through the import pipeline without
  crashing: supported-feature positives accepted cleanly, unsupported features flagged with
  warnings, never silently misinterpreted.

## 7. Invariants

1. The interchange is a DTCG resolver document — no figma vocabulary outside Toker Studio.
2. `construct` and `resolve` are pure; the input document is never mutated.
3. Documents carry concrete values — derivations bake; targets render values, never formulas.
4. Sets keep alias references (targets emit live `var()`/identifiers); modifier contexts bake.
5. Everything unresolvable or unrepresentable produces an issue or a warning — never a silent
   drop, never a broken import.
6. `structuredClone` is forbidden — figma's plugin sandbox is a V8 isolate without web APIs;
   `deepClone` (hand-rolled, JSON domain) is the one cloning mechanism.
7. `PX_PER_REM = 16` is the single rem/px meeting point.

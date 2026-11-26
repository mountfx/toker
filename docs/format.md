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

## 0. The pipeline — design rules

Toker is three pure functions around one interchange:

```
schema (authoring)                  a DTCG resolver document with data placeholders
   │  construct(schema, data)       the interpreter: palette fill, context expansion,
   ▼                                role binding, family generation, derivation baking
resolver document (interchange)     concrete values everywhere, aliases intact — this is
   │                                what tokens.json is
   ├─ resolve(document, input)      DTCG resolver §6 — one flat token structure per input;
   │                                derived per input, never stored as the interchange
   ├─► targets                      render(document) — pure functions of the document alone
   └─► Toker Studio                 planImport(document) — a pure figma-shaped plan, applied
                                    imperatively (wipe-and-rebuild) by the plugin
```

1. **The interchange is a DTCG resolver document.** No invented format, no figma-shaped tree,
   no flattened object. `tokens.json` is the resolver document (§4.1); the "one resolved
   object" is `resolve`'s per-input output — consumed inside targets, never stored as the
   interchange. Keeping contexts and live aliases in the interchange is what makes figma modes
   and CSS `var()` references possible.
2. **Outputs are pure functions of the interchange alone.** `render(document)` takes no schema
   and no data (§4). Everything a target needs must be in the document; everything
   unrepresentable is dropped with a warning, never silently.
3. **The construct is an interpreter, not a translator.** The schema *declares* the generation
   operations (a closed vocabulary — §1.1: palette fill, context expansion, role binding,
   family generation, derivation baking) and their targets (`palette.set`,
   `families[].modifier`); the data *supplies the values* (the closed input model: `schemes`,
   the palette library; `roles`, the semantic bindings — a third axis is a wire-format
   decision, never schema-local code). Every operation stays declarative and its output
   DTCG-expressible; adding one means a change to this spec.
4. **Switching vs binding.** Two relationships to a palette exist, both DTCG-native: a
   **switch** rebinds tokens per input at resolve time (modifier contexts — the schema writes
   `{axis}` context keys); a **binding** fuels tokens statically at construct time (role
   bindings + families, baked). A schema chooses per token group — chakra binds,
   shadcn-scheme switches.
5. **Targets may interpret naming conventions; they must never require them** — and schemas
   never reference output syntax (§4.2). The construct holds no structural opinions: every
   generation target is declared by the schema.
6. **Figma is a target with two halves**: a pure planning phase (`planImport`, fully unit
   tested without a figma runtime) and an imperative execution phase in the plugin. It is the
   only bidirectional target, and it is lossy by documented design (§5.3) — the losses are the
   target's constraints, recorded at the boundary with warnings, never silence.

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
| `palette?: { set?, steps, alphaSteps?, variants? }` | palette generation: the scale steps (e.g. radix `1–12` + `a1–a12`), optional per-variant palettes (`["light","dark"]`); `set` names the set receiving the generated groups (default `palette`) |
| `families?: [{ axis, modifier?, tokens }]` | data-driven family templates (chakra's per-role groups). `axis` must be `"role"` — families generate one token group per bound role into the modifier named by `modifier` (default `theme`); any other declared axis is a construct issue. `tokens[name][variant].$value` may contain `{scheme}`; the **variant key selects the context of the same name** (`light`/`dark`) |
| `scales?: { path: role }` | semantic scale declarations: a set- or modifier-qualified group path (`layout.spacing`, `density.spacing`) → its role. Closed role set: `spacing`, `radius`, `type`, `font`, `font-weight`. The construct validates that each path resolves in the declared set (or in a context of the declared modifier) and the role is known (issues otherwise); targets map roles to their platform idiom (§4.2, §4.3) — conformity by declaration, not by naming |

The profile's vocabulary is **closed** (§0 rule 3): a new generation operation or a third input
axis is a change to this spec, not schema-local logic.

### 1.2 Value types

DTCG types plus two documented profile types:

| Type | Value form |
| --- | --- |
| `color` | the DTCG object form; authors MAY write a 6/8-digit hex string, which the construct normalizes |
| `dimension` | `{ value, unit }` — `unit` is `px` or `rem` (the spec's closed enum) |
| `number`, `fontFamily`, `fontWeight` | DTCG forms |

The construct emits **only DTCG types** — constructed documents are format-conformant, with
exactly one documented waiver (the `$root` reference path, §3.3 / §6 Gate 1). Figma's variable
model additionally requires `string`/`boolean`, which are not DTCG types: Toker Studio's
**export** emits them for figma STRING/BOOLEAN variables with a warning — such a document is
knowingly not format-conformant until a schema re-types those tokens.

### 1.3 Names

Token and group names MUST NOT begin with `$` and MUST NOT contain `{`, `}` or `.`. The one
exception is the format's own reserved token name **`$root`** (§6.2 "root tokens in groups"): a
group may carry a `$root` token as its base value beside its variant steps — the schema layout
idiom for base-plus-scale (`radius.$root` = 0.625rem, `radius.sm` = `{radius.$root} * 0.6`).
Reserved `$`-properties: `$value`, `$type`, `$description`, `$extensions`. An object with
`$value` is a **token**; without one, a **group**.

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
   groups into the set the profile declares (`palette.set`, default `palette`); static sources
   declared in the schema survive (generated groups append as later sources — later wins in
   merges). A declared target set that doesn't exist is an issue.
2. **Context expansion** — context keys matching `{axis}` expand to one context per data value,
   with `{axis}` placeholders bound inside their sources. A modifier left with fewer than two
   contexts is a construct issue (a single context is a set, not a modifier — the resolver spec
   requires the choice).
3. **Role binding** — `{role}` placeholders resolve against `data.roles`; unknown roles issue.
4. **Family generation** — per profile `families` (axis `"role"`), one token group per bound
   role, generated into the modifier the family declares (`modifier`, default `theme`); each
   variant key selects the context of the same name, and a missing context is an issue — never a
   silent skip.
5. **Derivation baking** — math expressions and color ops evaluate to literals document-wide.
   Mixed-unit expressions issue instead of guessing a unit.
6. Palette-shortness, unknown placeholders, and failed evaluations all produce **issues**; the
   caller must not import a document with issues.

Output: a resolver document with concrete values everywhere. Input is never mutated
(`deepClone` boundary).

## 3. The interchange — resolution

The interchange is the resolver document of the DTCG 2025.10 Resolver CR.

### 3.1 Structural validation

`validateResolverDocument(v)` checks the document-level invariants the official resolver
test-suite pins (the official format schema covers token trees, not resolver documents):

- known properties only at the root, in sets (`description`, `sources`) and modifiers
  (`description`, `contexts`, `default`) — non-`$` unknowns issue; `$`-metadata (`$extensions`,
  `$defs`, `$schema`) rides the vendor channel
- a non-empty `resolutionOrder` of unique `{ $ref }` entries, each resolving to a declared
  set/modifier. Inline sets/modifiers (the resolver spec's other composition form) are
  **not supported** and issue explicitly
- set `sources` non-empty; context source arrays may be empty (a context may contribute nothing)
- at least two contexts per modifier
- source-level `$ref`s reference a declared set (never a modifier, never the resolution order),
  are exactly `{ $ref }`, and form an acyclic graph
- declared defaults reference declared contexts

### 3.2 `resolve(document, input)` (resolver §6)

1. **Input validation** — unknown modifiers, invalid contexts, missing modifiers without
   defaults → warnings.
2. **Ordering** — walk `resolutionOrder`; sets flatten in order, each modifier contributes its
   selected context's sources. Source-level `$ref`s expand recursively (cycle-safe; unresolvable
   or circular references warn and skip — never silent). Later sources win per key (deep merge;
   `$`-keys pass through as properties, except **`$root`** — the format's reserved group-base
   *token* (§6.2) — which merges as a token at its group path).
3. **Alias resolution** — `{dot.path}` strings resolve **deeply** against the flat structure:
   a path segment walk ending at a token object yields that token's `$value`; chains follow;
   cycles warn. Aliases live in `$value` and in `$root` subtrees (a `$root` token's value may
   be an alias like any other's).
4. **Purity** — `resolve` never mutates its input (the flat structure is cloned from sources).

### 3.3 Reference forms

| Form | Meaning | Resolved when |
| --- | --- | --- |
| `{dot.path}` string | alias to a token's value | by `resolve` per input |
| `{group.$root}` | alias to a group's base token (format §6.2 "root tokens in groups") — the scale-step idiom: `{spacing.$root}` addresses the base a family of steps derives from | by `resolve` per input. **Documented deviation**: the format's §6.2 prose sanctions `$` inside reference paths while its bundled `format.json` alias pattern lags and rejects every `$` segment; the conformance gate waives exactly that pattern (§6 Gate 1) |
| `sources: [{ $ref: "#/sets/x" }]` | source-level set composition (resolver §references) | expanded recursively before flattening — by `resolve`, the walk and the figma import |
| `components: { $ref: "#/a/b/$value/components" }` | composed color, property-level (format §7.3) | read-side by Toker Studio; at render time a **reference to the referenced color with the alpha applied** when that color is a base token — a baked concrete color otherwise (§4.2/§4.3) |
| `alpha: { $ref: "#/a/b/$value" }` | aliased opacity — the referenced token holds figma's percentage (50 = 50%) | same |

## 4. Targets

`render.tailwind(document)` & co. — no schema, no data required at render time (§0 rule 2).
Targets may interpret the document's naming conventions (§4.2) but must never require a
particular one, and schemas never reference output syntax. Everything unrepresentable is
**dropped with a warning, never silently**.

**The axis model.** Every modifier is an axis, and every output reconstructs the document's
resolution chain in its totality — the last `resolutionOrder` item whose selected context
defines a path *owns* that path's value, and that is true per input in every target:

- **CSS** resolves it by the cascade: every axis's default context defines its layer of
  variables at `:root`, every non-default context is a class block overriding that layer, and
  references propagate (`--primary: var(--primary-light)`) — so switching one axis re-points
  every token that flows through it (§4.2).
- **Code** resolves it by axis-parameterized references: a token whose value (transitively)
  references another modifier's layer becomes a function of that axis, and the bodies forward
  their parameters down the chain (§4.3) — resolver §6 as code.

The precondition is authoring: **an axis reaches a token only through the layer it switches.**
A token referencing the palette directly will not follow a scheme axis; that is the author's
graph, rendered faithfully. Paths defined by several axes are shadowed (the later axis owns the
value — warned); paths not defined in every context of their axis have no accessor (warned).

### 4.1 json

The document verbatim plus a `$schema` stamp pointing at the official DTCG resolver schema URL
(the `schemaId` the official resolver test-suite fixtures carry) — the stamp names the
document's own format.

### 4.2 tailwind (`globals.css`)

Shadcn/ui-idiomatic (tailwind v4). **Every modifier is an axis, rendered as a cascade layer** —
no axis is ever frozen and none is privileged:

- **The base layer** (sets + every modifier's *default* context) → `:root`, with alias values
  kept as **live `var()` references** (`--radius-lg: var(--radius)`,
  `--primary-light: var(--color-pink-600)`).
- **Scale groups declare their base with the format's `$root` token** (§6.2): the base renders
  as the group's own variable (`--radius`, `--spacing`) — the multiplier tailwind's utilities
  derive from — and the steps render beside it (`--radius-sm`, `--spacing-2`). A declared
  **arithmetic `spacing` scale collapses to the multiplier alone**: every step whose value is
  N × base (alias steps resolving through their target first) is omitted — tailwind derives it
  as `calc(var(--spacing) * N)`, so each step's utility value is preserved exactly. The
  multiplier's declaration is the base token's own emission (rendered verbatim per §1.6); a
  step-only scale gets a synthetic multiplier — rem when the whole scale is rem, px otherwise.
  Divergent steps keep their own variables and win for their utility — totality is never
  traded for idiom. Non-spacing scales always stay per-step.
- **Every non-default context of every axis** → a `.{kebab}` class block overriding that axis's
  layer of variables (`.dark`, `.blue`). Because downstream layers *reference* upstream layers
  (`--primary: var(--primary-light)`), the cascade composes the axes — `.blue.dark` resolves
  through both overrides with no cartesian selectors. Context-class names collide across axes →
  the later block is emitted as `.{axis}-{context}`, warned. Aliases into the base structure or
  the same context stay live `var()` references; values that reference neither bake.
- `@theme inline` maps each color token once (`--color-background: var(--background)`).
- `@custom-variant dark (&:is(.dark *))` when an axis contributes a `.dark` context class.
- **Composed §7.3 colors** (aliased components + alpha) keep their **color reference** and apply
  the alpha on top — `color-mix(in oklab, var(--pink-500) 50%, transparent)`; an aliased alpha
  resolves to its number (figma's percentage — 50 = 50%). Only when the referenced color is not
  a base token does the composed value bake to a concrete color.
- **Naming**: the modifier prefix strips from context tokens (`Theme.background` →
  `--background`); a leading segment naming a tailwind theme namespace is kept and normalized,
  so the variable lands in the utility namespace its name claims (`Color.pink.500` →
  `--color-pink-500`); everything else kebab-joins (`spacing.4` → `--spacing-4`). Collisions
  fall back to suffixed names, warned.
- **The Tailwind theme-variable contract** (the shadcn pairing): the target connects tokens to
  tailwind's utility namespaces **by declaration or by name**. Declared scales (profile
  `scales`, §1.1) are emitted in **`@theme static`** — tailwind's idiomatic home: they create
  or override the utility classes their role claims, tailwind turns them into `:root`
  variables, and `static` keeps an unused step available for arbitrary use. **A declared
  `spacing` scale collapses to the multiplier when it is arithmetic** (step N = N × base; the
  utilities are `calc(var(--spacing) * N)`, so every step's value is preserved) — irregular
  scales stay per-step. Namespace-named tokens (`--color-*`, `--font-*`, `--radius-*`, …)
  connect the same way by their names; tokens outside any namespace stay plain variables
  (`:root`, tailwind's own guidance). Context-overridden tokens keep the shadcn form: `:root` +
  class blocks, lifted via `@theme inline`. The registry-compatibility contract test
  (`tailwind-contract.test.ts`) pins the shadcn pairing — every variable shadcn/registry
  components consume must exist and resolve. What the document does not define, tailwind's
  default theme supplies: the output is an override layer — a complement, never a replacement.
  **Length interpretation**: unitless figma numbers render as px within the length namespaces
  and declared length scales (§5.2's documented round-trip loss, recovered at the boundary).
- **Units verbatim** per §1.6 (`--border: 1px`, `--radius: 0.625rem`).

### 4.3 swiftui (`Tokens.swift`) / kotlin (`Tokens.kt`)

The same axis model as CSS, in each platform's idiom — **a token whose value (transitively)
references another modifier's layer becomes a function of that axis; everything else stays a
constant**:

- Base tokens nest into namespaces by path under the digit-merge below (`Tokens.Color.pink500`).
- **Scale groups** (a `$root` base with steps, format §6.2) render as a namespace carrying the
  base as **`root`** followed by the steps — mirroring the document structure, figma's
  group-path variable and CSS's `--spacing`; there is no case-distinct sibling leaf. When the
  profile declares the scale (§1.1) and a step's value is an exact **integer multiple** of the
  base, the step renders **base-relative** — `static let _2 = Tokens.Spacing.root * 2` /
  `val _2 = Tokens.Spacing.root * 2` — the derivation the construct baked stays visible in the
  platform's idiom, and the base is qualified by the same reference machinery as every other
  reference (a step aliasing the base renders as that reference). Fractional factors
  (radius × 0.6) and divergent steps (a designer's off-pattern edit) render as literals — the
  value analysis gates the form; totality is never traded for idiom. The base precedes the
  steps regardless of document order (kotlin's object initialization is order-sensitive). An
  undeclared `$root` group keeps the structure but renders literals — idiom needs the
  declaration.
- Every axis nests modifier → context → tokens for **all** of its contexts
  (`Tokens.Scheme.Pink.primaryLight`, `Tokens.Scheme.Blue.primaryLight`); earlier axes also keep
  their flat default-context leaves (`Tokens.Scheme.primaryLight`) — the per-input defaults
  other layers' references bind to.
- Axis-dependent tokens render as **functions with default arguments** — the code-target
  analogue of the cascade. The signature covers the token's full transitive dependency closure,
  and the body forwards its own parameters down the chain —
  `static func cta(_ brand: BrandAxis = .a, _ season: SeasonAxis = .summer) -> SwiftUI.Color { season.tint(brand) }` —
  resolver §6 as code, for any number of axes. One generated selection enum per depended-on axis
  (`SchemeAxis`, cases = the context names) resolves the reference per selection; a path must be
  owned by **every** context of its axis for an accessor to exist (a partially-defined path has
  inputs where it does not exist — any emitted value would lie), and paths a later axis shadows
  never appear (that axis's enum carries the value); both cases warn.
  Aliases referencing base tokens or the **same context** emit plain identifier references
  (resolved combination-first, mirroring the resolver's per-input shadowing); unresolvable
  references warn.
- **Composed §7.3 colors** keep their color reference and apply the alpha on top —
  `scheme.primaryLight.opacity(0.5)` (swift) / `scheme.primaryLight.copy(alpha = 0.5f)` (kotlin)
  when the color is axis-dependent, `Tokens.Color.pink500.opacity(0.5)` when it is not; an
  aliased alpha resolves to its number (figma's percentage). Only when the referenced color is
  unreachable does the composed value bake to a concrete color.
- `rem` converts to its px equivalent (§1.6) — the spec's own px ≡ dp/pt equation.
- Naming: PascalCase namespaces, camelCase leaves. **A digit-leading name merges into its parent
  segment** — the number becomes a suffix of a real word (Material's `primary40`): the palette
  steps flatten into the hue's parent (`Tokens.Color.pink500`) and a scale group dissolves into
  its parent with the base as the bare group name — `--spacing`'s counterpart is `spacing`,
  `--spacing-4`'s is `spacing4`, `--radius-2xl`'s is `radius2xl`. The merge is recursive and
  uniform (a group containing one digit-leading child dissolves entirely); non-numeric groups
  keep their nesting (`Color.Base`, `Theme.Light`). Digit-leading names at the document root
  have no parent to merge into — they warn and render verbatim. Keywords escape per language
  (backticks in swift/kotlin), collisions get numeric suffixes — all warned. The base precedes
  its readers: kotlin's object initialization is order-sensitive, and an initializer reading a
  later-declared property yields zero — silently wrong is still wrong, so every base hoists
  before its first reader. Axis selection enums are `{Modifier}Axis` (swift camelCase cases,
  kotlin PascalCase).
- App-side note (not generated): runtime axis switching composes through the platform's
  environment mechanism — SwiftUI `Environment` / Compose `CompositionLocal` — by selecting one
  context per axis and calling the resolved accessors; the generated resolver functions are
  what make that bridge trivial.

### 4.4 react-native (`tokens.ts`)

React Native has no cascade and no variables — the idiomatic currency is plain objects selected
at runtime through React context. The target emits framework-free TypeScript whose values are
RN-shaped:

- **The token tree** nests into `export const Tokens` by path under the §4.3 digit-merge
  (`Tokens.Color.pink500`, the scale base as the bare group name) —
  numbers are dp (the spec's px ≡ dp equation, §1.6; rem ×`PX_PER_REM`), colors are
  RN-parseable strings (hex; `rgba()` when the value carries alpha), `fontWeight` renders as
  the string form react-native's `TextStyle` expects (`'400'`).
- **Every axis is a string-literal union + a per-case object** — `type ThemeAxis = 'light' |
  'dark'`, `const Theme = { light: {…}, dark: {…} }`: the axis's owned paths per context,
  references resolved per combination. A dep-ful accessor is an arrow function of the axes it
  depends on; call sites forward the enclosing scope's axes and default the rest — resolver
  §6 as code, the §4.3 contract in TS idiom.
- **References survive as identifier chains** — `primary: Tokens.Color.pink600` — and
  because an object literal cannot read its own members during initialization, every member
  whose value reaches back into `Tokens` (or derives from a scale sibling) is a **getter**:
  lazy evaluation resolves after the literal is complete. This is the JS `var()` chain.
- **Declared scales** follow the §4.3 gate: integer-factor steps render base-relative through
  getters (`get _2() { return this.root * 2 }`); fractional and divergent steps stay literal.
- **Composed §7.3 colors** keep their reference via a generated `withAlpha(hex, alpha)`
  helper — emitted only when the file uses it.
- **Unrepresentable values warn, never silently**: gradients (component territory —
  `expo-linear-gradient` props, not `StyleSheet`) and a shadow's Android `elevation` (no
  token source — the iOS shadow props emit, `elevation` does not).
- **App-side note (not generated)**: runtime switching composes through React context — one
  context holding the selected case per axis; the per-case objects index by it, so the
  consumption hook is one line (`const theme = Theme[useColorScheme() ?? 'light']`).

## 5. The figma boundary (Toker Studio)

Figma's model has one mode axis per collection, literal values only, and no unit concept. The
DTCG resolver spec does not model figma modes — **Toker Studio derives collections and modes from
the document's structure** (a documented design decision, plugin code, not interchange). The
translation splits into a **pure planning phase** (`planImport` — a figma-shaped plan,
unit-tested without a figma runtime) and an **imperative execution phase** in the plugin
(wipe-and-rebuild); figma is the only bidirectional target (§0 rule 6):

### 5.1 Import (document → figma)

Import **validates first**: `validateResolverDocument` gates every incoming document — an invalid
document is rejected with its issues and never reaches the wipe. The same gate guards the
Generate path between construct and import.

| Document | Figma |
| --- | --- |
| set | collection, single `Default` mode |
| modifier | collection whose modes are the modifier's context names |
| set source path `a/b/c` | variable name `a/b/c` (the **flat semantic path**) |
| group `$root` token (format §6.2 — the group's base value) | variable named after the **group path** (`layout.radius.$root` → `radius`); the group's children nest beside it (`radius/none`, …) — the figma structure: the base at the collection level, the scale scoped under its name |
| variable whose name prefixes deeper variables (a base + its scale) | exported as the group's **`$root` token** — the base-plus-steps structure round-trips |
| `{dot.path}` alias | resolved through a flat-path index → figma alias to (collection, variable); unresolved aliases warn and stay as paths. The figma alias carries the collection qualifier — the document's flat path does not (§5.2) |
| composed color `{$ref, alpha}` | alias + alpha override; an aliased alpha resolves through the same index |
| dimension `rem` | px number (`×PX_PER_REM`); `px` verbatim — the unit rides the `toker:` provenance description so export can restore it (§5.2) |
| `$type` | figma var type (`color`→COLOR, `dimension`/`number`→FLOAT, `boolean`→BOOLEAN, else STRING); unrepresentable composite `$type`s warn |
| set/modifier `description` | **dropped with a warning** — figma has no `VariableCollection.description` |
| token `$description` | kept; provenance rides the same description under the **`toker:` prefix** (e.g. `toker: {"alpha":"X/Y"}\nuser note`) |

Import **replaces everything**: every local variable collection is deleted first, then rebuilt
(wipe-and-rebuild). Workflow consequence: the schema generates the **starting point** — after
editing in figma, the exported document is authoritative, and re-running Generate discards the
manual edits. The schema is never consulted on export (§0 rules 1–2).

### 5.2 Export (figma → document)

A figma alias is **collection-qualified** (`Collection/Variable`); the document's flat path is
the variable name alone — export strips the collection qualifier, import re-attaches it.

**The export's scales mapping**: the export tool owns its own scales configuration, authored in
the plugin UI as **role slots** — the mapping reversed: two fixed slots (the roles whose
declaration is load-bearing for the targets, `spacing` and `radius`), each dropdown assigning
*one* of the file's variable groups (a candidate is every proper prefix of a variable name) —
at most one group per role, which is what the targets assume (tailwind has one `--spacing`
namespace). Persisted as the export tool's own plugin data; export writes it into the exported
document's `$extensions["dev.toker"].scales` (§1.1). **Import and export are
independent tools**: the import stores nothing the export reads, and the export reads nothing
an import stored — a figma-first file declares its scales in the export UI, a schema-first
file carries them in its profile (whose role vocabulary stays the full closed set, §1.1).
Construct-side profile parts (`roles`, `palette`, `families`) are schema authoring artifacts;
they do not round-trip through figma.

| Figma | Document |
| --- | --- |
| collection with one mode | set with inline tokens |
| collection with multiple modes | modifier, contexts keyed by mode names |
| `VARIABLE_ALIAS` | `{dot.path}` alias over the variable name's flat path (`BrandA/accent` → `{accent}`); an ambiguous flat path (the same variable name in several collections) warns — the document alias cannot disambiguate, resolution order decides |
| composed color (alias + opacity) | DTCG §7.3 property-level reference over the flat path: `components: {$ref: "#/a/b/$value/components"}` + `alpha` |
| literal color + aliased opacity | the reference resolves and bakes into `alpha` (figma's own constraint); a per-mode opacity variable warns — the first mode's value bakes |
| dimension FLOAT | `dimension` again — the unit rides the `toker:` provenance description written on import (`{"unit":"rem"}` / `{"unit":"px"}`); `rem` re-divides by `PX_PER_REM`. Without provenance a FLOAT exports as `number` (a user-created variable has no unit history) |
| STRING/BOOLEAN variable | `string`/`boolean` `$type` with a warning — not DTCG types (§1.2); the export is knowingly not format-conformant there |
| names containing `.` | warned — dots are the alias path separator, they cannot round-trip |
| variable whose name prefixes deeper variables (a base + its scale) | the base becomes the group's **`$root` token** (format §6.2) and the steps nest beside it — order-independent, both insertion orders converge on the same structure; aliases pointing at the group path re-target `{path}` → `{path.$root}`. **No collision is ever skipped** — a base-plus-scale structure always round-trips |

### 5.3 Known figma boundary

Opacity set on a *referenced* token in figma's variables-table UI does not persist —
`VariableAlias` is a bare pointer. Alpha survives the round-trip only when baked into the value
(`VariableComposedColor` or an RGBA literal).

## 6. Conformance

- **Vendored official materials** (`packages/core/vendor/dtcg/`, commit pinned in its README):
  the official bundled `format.json` schema and the 2025.10 test-suite fixtures (format and
  resolver suites).
- **Gate 1** — every token tree inside every constructed document (every set source, every
  modifier context source) validates against the official `format.json`, with one documented
  waiver: `$root` reference paths — the format spec's own §6.2 prose sanctions them
  ("{color.accent.$root} resolves to …") while its bundled alias pattern lags and excludes `$`
  from every segment; we follow the prose (§1.3, §3.3), and the waiver is exercised by every
  shadcn-family document. The construct otherwise emits only DTCG types (§1.2 — figma's
  string/boolean live at the export boundary, warned there).
- **Gate 2** — the vendored schema itself behaves on the format fixtures: positives validate,
  negatives fail (semantic rules the schema cannot structurally express are tracked upstream and
  skipped explicitly).
- **Gate 3 (resolver)** — every vendored resolver fixture classifies through
  `validateResolverDocument`: positives validate cleanly, except inline-form fixtures, which
  fail with the explicit inline-unsupported issue (Toker declares sets/modifiers by name);
  every negative produces at least one issue.
- **Gate 4 (Toker Studio tests)** — every format fixture classifies through the import pipeline
  without crashing: supported-feature positives accepted cleanly, unsupported features flagged
  with warnings, never silently misinterpreted.

## 7. Invariants

1. The interchange is a DTCG resolver document — no figma vocabulary outside Toker Studio.
2. `construct` and `resolve` are pure; the input document is never mutated.
3. Documents carry concrete values — derivations bake. Targets render values and
   axis-parameterized *references* — never formulas, never provenance plumbing.
4. References survive rendering: sets and modifier contexts emit live references (CSS `var()`
   chains, code identifier references and axis-parameterized functions) — the output
   reconstructs the resolution chain in its totality (§4). Only values that reference nothing
   bake, and shadowed or partially-defined paths warn.
5. Everything unresolvable or unrepresentable produces an issue or a warning — never a silent
   drop, never a broken import.
6. `structuredClone` is forbidden — figma's plugin sandbox is a V8 isolate without web APIs;
   `deepClone` (hand-rolled, JSON domain) is the one cloning mechanism.
7. `PX_PER_REM = 16` is the single rem/px meeting point.

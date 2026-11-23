# token-schema format v2 — normative specification

Status: normative for `@token-schema/core` v2. Status: **draft implemented by this repository**.

v2 has two artifacts and a set of targets:

- the **schema** — the authoring artifact. A target-agnostic program describing tokens, variant
  dimensions, references, derivations and data-driven families. It follows the W3C DTCG
  conventions and extends them with a documented profile (`$variants`, `$axes`, `$family`,
  root `version`/`name`/`roles`).
- the **tree** (`tokens.json`) — the interchange artifact. **DTCG-exact**: tokens, groups, typed
  values, `{dot.path}` aliases and sanctioned `$extensions` metadata. Produced by materializing a
  schema (the figma plugin's Generate), or exported from Figma.
- the **targets** — css/tailwind, swiftui, kotlin, json — render a tree into platform code. They
  reconstruct derivations and dimension structure from the tree's `$extensions` metadata; no
  schema is required at render time.

Figma is a target with limitations (one mode axis per collection, literal values only). The
schema never encodes Figma concerns; the materializer handles them.

---

## 1. Schema

### 1.1 Root

```jsonc
{
  "version": 2,
  "name": "shadcn",
  "description": "…",                                   // optional
  "roles": ["primary", "neutral", "destructive"],       // optional — the one global vocabulary
  "<Collection>": { … }                                 // top-level groups (= figma collections)
}
```

`version` MUST be `2`. `roles` declares the named handles that `{role}` placeholders in references
resolve against; project data binds each role to a scheme. Everything else at the root is a group.

### 1.2 Names

Token and group names MUST NOT begin with `$` and MUST NOT contain `{`, `}`, `.` or `/`
(DTCG restrictions plus `/`, which is the Figma name-separator). Reserved `$`-properties:
`$value`, `$type`, `$description`, `$variants`, `$axes`, `$family`, `$extensions`.
An object with a `$value` property is a **token**; an object without one is a **group**.

### 1.3 Tokens and values

A token carries `$value` and optionally `$type` and `$description`:

```jsonc
"white": { "$type": "color", "$value": { "colorSpace": "srgb", "components": [1, 1, 1], "hex": "#ffffff" } }
```

Value forms:

| Form | Shape |
| --- | --- |
| color | `{ "colorSpace": "srgb", "components": [r, g, b], "alpha"?: 0–1, "hex"?: "#rrggbb[aa]" }` — components are 0–1 floats; authors MAY write a 6/8-digit hex string, which the construct normalizes to the object form |
| dimension | `{ "value": number, "unit": "px" \| "rem" }` |
| number | a JSON number |
| boolean | `true` / `false` — **profile extension** (Figma needs it; not a DTCG type) |
| fontFamily | a string or array of strings — DTCG `fontFamily` |
| fontWeight | a number 1–1000 — DTCG `fontWeight` |
| string | any other string — **profile extension** (DTCG has no string type; Figma needs it) |
| alias | a string of the form `{dot.path}` — see 1.5 |
| math | a string containing `{refs}` and infix operators — see 1.6; only valid on `dimension`/`number` tokens |
| color op | `{ "$op": … }` — see 1.7 |

`$type` MAY be omitted on an alias token; it then resolves to the referenced token's type
(DTCG rule). The construct always emits explicit `$type`s into the tree.

A token MAY carry `$variants`:

```jsonc
"background": {
  "$type": "color",
  "$variants": {
    "theme": {
      "light": { "$value": "{Color.base.white}" },
      "dark":  { "$value": "{Color.{neutral}.950}" }
    }
  }
}
```

`$variants` maps dimension name → dimension value → a value node. The dimension names and values
must be declared by the enclosing scope (1.4) — except for **token-local axes**: a variant
dimension not declared by any enclosing scope is a local axis (resolved to name suffixes
everywhere).

### 1.4 Groups and scopes

A group MAY carry `$description`, `$axes` and `$family`. `$axes` declares the **variant
scope** of the group's subtree — the ordered axes everything inside lives in:

```jsonc
"Mode": {
  "$axes": { "theme": ["light", "dark"] },         // closed axis: values authored here
  "background": { … }
},
"Scheme": {
  "$axes": { "scheme": "data", "theme": ["light", "dark"] },
  "primary": { … }
}
```

- **Declaration order is priority.** The first axis is the *switch axis*: it becomes Figma's mode
  axis and CSS's cascade (`:root` / `.<value>`); Swift/Kotlin nest all axes as namespaces in order.
  Remaining axes resolve to name suffixes in Figma and CSS.
- A **closed axis** authors its values inline. A **data axis** (`"<name>": "data"`) takes its values
  from project data at construct time (see 1.8).
- Scope groups MUST NOT nest inside scope groups. Scope axes must not be re-declared by nested
  groups; token-local axes must not collide with scope axes of the same name with different values
  (an axis name appearing with different value sets anywhere in a definition is an error).
- A scope axis **without** a `$variants` entry on a token is a *parameterized axis*: the token's
  value expression is instantiated once per axis value, with `{<axis>}` placeholders in references
  substituted per value (see 1.5). This is how scheme-switching tokens are expressed. If the value
  contains no `{<axis>}` placeholder, the instantiations are identical and collapse to a single
  value — so mode-invariant tokens inside a scoped collection are legal. When a token *does*
  declare `$variants` for a scope axis, its keys must cover the axis's values exactly.

### 1.5 References

A reference is a DTCG alias — a `$value` string `{dot.path}`. Path segments may contain
**placeholders** wrapped in braces:

| Placeholder | Resolves to |
| --- | --- |
| `{<role>}` where `<role>` ∈ root `roles` | the scheme the role is bound to by project data (e.g. `{Color.{primary}.600}`) |
| `{scheme}` inside a scheme context (scheme axis or scheme family) | the current scheme's name |
| `{role}` inside a role context (role family) | the current role's name |
| `{scheme}` inside a **role** context | the current role's bound scheme |
| `{<axis>}` for the scope's own closed axis | the current axis value (parameterized instantiation) |

Resolution is per instantiation context; a placeholder that matches nothing is a construct issue.
References are resolved against the **final materialized tree** — they may address names produced
by families, scopes and variants (e.g. `{Theme.background-light}`, the suffixed materialization of
`Theme.background`'s theme variants).

### 1.6 Math expressions

A `dimension` or `number` token's `$value` MAY be an expression string:

```jsonc
"radius":    { "$type": "dimension", "$value": { "value": 10, "unit": "px" } },
"radius-sm": { "$type": "dimension", "$value": "{Layout.radius} * 0.6" }
```

Grammar: `{dot.path}` references interleaved with infix operators, parentheses and numbers,
evaluated with [expr-eval] (the library Tokens Studio uses). A value string that is exactly one
`{…}` reference is an alias, not an expression. Operands resolve through alias chains to numbers;
dimension operands contribute their numeric value. Unit rules: operands carrying units must agree
(`px` with `px`); unitless operands mix freely; the result carries the operands' unit (or is
unitless). A `{ref}` alone in an expression context contributes its value. Evaluation failures
(unknown refs, cycles, unit conflicts, non-numeric operands) are construct issues.

[expr-eval]: https://www.npmjs.com/package/expr-eval

### 1.7 Color operations

A `color` token's `$value` MAY be a structured operation:

| Op | Args | Semantics |
| --- | --- | --- |
| `$mix` | `a`, `b`, `t` (0–1) | interpolate `a` → `b` in OKLab (cartesian, as CSS `color-mix(in oklab, …)`) |
| `$darken` | `color`, `amount` (0–1) | subtract `amount` from the OKLab L channel, clamped |
| `$lighten` | `color`, `amount` (0–1) | add `amount` to the OKLab L channel, clamped |
| `$alpha` | `color`, `amount` (0–1) | set the alpha channel |

Args are value nodes (aliases, literals, nested ops). Results are color objects. The construct
evaluates ops to literals and records the op in the tree's provenance metadata so targets can
re-express it.

### 1.8 Families

A group whose only reserved property is `$family` is a **data-driven placeholder**: the group is
replaced, per value of its data axis, by one group named after the value. Two forms:

```jsonc
"scheme": {
  "$family": { "axis": "scheme", "steps": [50, 100, …, 950],
               "alphaSteps"?: ["a1", …], "variants"?: ["light", "dark"] }
},
"role": {
  "$family": { "axis": "role", "tokens": { "<name>": <value node>, … } }
}
```

- **Palette form** (`steps`): per scheme, one group containing one token per step — the token name
  is the step, the value is the scheme's palette color, positionally paired. `alphaSteps` extends
  the step keys (radix's hand-tuned alpha variants, supplied positionally after the solid steps).
  `variants` produces one group per variant named `<scheme>-<variant>`, each with its own palette.
- **Token-set form** (`tokens`): per axis value, one group named after the value containing the
  given tokens. Values may reference `{role}` / `{scheme}` — the current axis context.

The data axis named `scheme` takes its values from the project's schemes; the axis named `role`
takes its values from the project's bound roles. A data axis without a family is legal (its values
drive scope instantiation only).

### 1.9 Validation (construct issues — never silently skipped)

- every `{placeholder}` resolves (role bound, axis in context)
- every reference resolves against the materialized tree; no reference cycles
- every scope's closed axis is covered by every token (explicit `$variants` or a `{<axis>}`
  placeholder)
- axis value sets are consistent wherever an axis name appears
- palette data: one value per step (plus alpha steps), all 6/8-digit hex; per-variant palettes for
  `variants` families; role bindings point at existing schemes
- expressions and color ops evaluate (types and units checked, no cycles)
- names obey 1.2

---

## 2. Materialization (construct)

`construct(definition, data) → { tree, issues }` where `data` is:

```jsonc
{
  "schemes": { "<scheme>": ["#…", …] | { "<variant>": ["#…", …] } },
  "roles":   { "<role>": "<scheme>" }
}
```

Materialization is a pure function of schema + data, deterministic in declaration order:

1. Top-level groups become tree top-level groups (= Figma collections).
2. A scope group's first axis becomes the collection's Figma modes (axis values verbatim as mode
   names); other axes and token-local axes become name suffixes (`<token>-<value>`, composed for
   multiple axes in declaration order).
3. Tokens instantiate per axis value combination; explicit `$variants` supply per-value values,
   parameterized axes substitute placeholders. All-identical instantiations collapse to a single
   value.
4. Families replace their placeholder group per data value.
5. References resolve against the finished tree (chains followed); math expressions and color ops
   evaluate to literals with their formula recorded in provenance.
6. The collection's Figma mode list and axis contexts are written into the tree metadata (3.2).

---

## 3. Tree (`tokens.json`)

### 3.1 Shape — DTCG-exact

```jsonc
{
  "Color": {
    "$extensions": { "dev.token-schema": { "modes": ["Default"] } },
    "base": {
      "white": { "$type": "color", "$value": { "colorSpace": "srgb", "components": [1, 1, 1], "hex": "#ffffff" } }
    },
    "pink": {
      "50": { "$type": "color", "$value": { … } },
      …
    }
  },
  "Mode": {
    "$extensions": { "dev.token-schema": { "modes": ["light", "dark"], "axes": {
      "theme": { "resolve": "mode", "values": ["light", "dark"] } } } },
    "background": {
      "$extensions": { "dev.token-schema": { "modeMap": true } },
      "light": { "$type": "color", "$value": "{Theme.background-light}" },
      "dark":  { "$type": "color", "$value": "{Theme.background-dark}" }
    }
  },
  "Layout": {
    "$extensions": { "dev.token-schema": { "modes": ["Default"] } },
    "radius":    { "$type": "dimension", "$value": { "value": 10, "unit": "px" } },
    "radius-sm": { "$type": "dimension", "$value": { "value": 6, "unit": "px" },
                   "$extensions": { "dev.token-schema": { "formula": "{Layout.radius} * 0.6" } } }
  },
  "Color": {
    "$extensions": { "dev.token-schema": { "modes": ["Default"] } },
    "base":  { "$type": "color", "$value": { "colorSpace": "srgb", "components": [0, 0, 1], "hex": "#0000ff" } },
    // composed color — a DTCG §7.3 property-level reference into the aliased
    // color's components, with the alpha override riding on the value
    "muted": { "$type": "color",
               "$value": { "colorSpace": "srgb",
                           "components": { "$ref": "#/Color/base/$value/components" },
                           "alpha": 0.5 } }
  }
}
```

- top-level groups = Figma collections; nested groups = Figma name segments (a Figma variable
  `a/b` is the nested group `a` → token `b`).
- tokens are DTCG tokens: `$type`, `$value` (literal, alias string, or evaluated result),
  `$description`.
- a token whose values differ per Figma mode is a **mode-map group**: children keyed by mode name,
  marked `"modeMap": true`. Identical per-mode values collapse to a plain token.
- the extension key is `dev.token-schema`; foreign tools MUST preserve it (DTCG `$extensions`
  rule) and will otherwise see plain tokens/groups.

### 3.2 `$extensions.dev.token-schema` payload

| Field | On | Meaning |
| --- | --- | --- |
| `modes: string[]` | collection | the Figma mode names, verbatim; absent → single mode `Default` |
| `axes: Record<axis, { encoding: "mode" \| "name", values: string[] }>` | collection | the axis contexts: which axes the collection's tokens vary on and how they are encoded |
| `modeMap: true` | group | the group's children are per-Figma-mode values (keys = mode names) |
| `formula: string` | token | the math expression the value was evaluated from |
| `colorOp: object` | token | the color op the value was evaluated from |
| `offset: string \| number` | token | a length offset on an alias (no DTCG-native form; rare) |

**Composed colors** are not extension data: an aliased color with an alpha override is a DTCG
color value whose `components` is a §7.3 property-level reference and whose `alpha` is either a
0–1 fraction or a `{"$ref": "…/$value"}` pointer to a numeric token. Pointer conventions:

- RFC 6901 syntax: `#` root, `/` separators, `~0`/`~1` escapes for `~`/`/` in names
- the `$value` segment anchors into the token object (matching the document's real keys)
- resolution follows alias chains before descending into `components`; a pointer that lands on a
  mode-map group degrades to per-mode resolution in the targets (same rules as curly aliases)

`alpha`/`offset` extend the notation for Figma's composed colors (alias + opacity override) —
Figma can express them natively; the tree records them so imports and targets can reconstruct.

### 3.3 Figma mapping

- collection ↔ tree top-level group; variable name ↔ nested group path joined with `/`
- alias `{a.b.c}` ↔ Figma `VARIABLE_ALIAS` to `a/b/c`
- color values ↔ Figma RGB (`components` are 0–1); `alpha` ↔ composed opacity (alpha × 100 %)
- dimension ↔ Figma FLOAT (the unit is metadata; Figma numbers are unitless px)
- mode-map tokens ↔ one variable with per-mode values; suffix-encoded axes ↔ variable names
- provenance (formula/colorOp/alpha/offset) ↔ **variable description fields**: a token's
  provenance is serialized as JSON into the variable description, prefixed `token-schema: `;
  descriptions without the prefix are user-authored and preserved.
- **collection metadata does not persist**: the plugin API exposes no
  `VariableCollection.description`, so a collection's `axes` contexts are not stored in figma.
  On export the `modes` list is reconstructed from figma natively and the mode-resolve axis
  drives `:root`/cascade through it; suffix-encoded axes are inherent in the variable names;
  full axis vocabulary returns when the tree is regenerated from the schema.

### 3.4 Reconstruction invariant

Export → tree → target needs **no schema**: provenance in `$extensions` (from descriptions)
restores formulas and axis contexts; values restore everything else. A derived token whose stored
literal no longer matches its re-evaluated formula yields a **drift warning** at render time —
edit the base token, not the derived one.

---

## 4. Targets

### 4.0 Units

The DTCG dimension type has exactly two units (`px`, `rem`). The spec equates `px` with native
platform units ("equivalent to dp on Android and pt on iOS") and defines `rem` as "multiple of
system's default font size" — deliberately without a normative px factor. The unit policy:

- **Schemas declare the semantically correct unit per token.** Scalable lengths (radii, spacing,
  typography) author in `rem`; hairlines (`border-width`) stay in `px` — a hairline must not scale
  with the user's font size.
- **CSS emits the declared unit verbatim.** No conversion happens at the CSS boundary: `0.625rem`
  stays `0.625rem`, `1px` stays `1px`.
- **Figma and native code convert rem → px at their boundary** (figma number variables are unitless
  and interpreted as px; SwiftUI points and Android dp are px-equivalent per the spec). The factor
  is the browser-default convention, defined once as `PX_PER_REM = 16` in `core/src/units.ts` —
  the only place in the codebase where rem and px meet.
- Untyped numbers are unitless quantities (ratios, counts) and pass through everywhere unconverted.

figma export cannot recover dimension-ness (a FLOAT variable is unitless), so exported tokens
declare `$type: "number"`; schemas re-declare dimensions on re-import.

Uniform dimension policy, derived from the tree's `dimensions` metadata (a scope-less tree has
none — everything is name-suffix encoded or plain):

| Target | `encoding: "mode"` axis | `encoding: "name"` axes |
| --- | --- | --- |
| tailwind (`globals.css`) | `:root` for the first mode value, `.<kebab value>` classes for the rest | folded into the flat custom-property name |
| swiftui / kotlin | nested namespace (`enum Light` / `object Light`) per value | folded into identifiers |

Naming: tailwind uses shadcn-style flat kebab names (collection segment dropped; collisions fall
back to the full path, then a numeric suffix — warned). Swift/Kotlin mirror the tree into nested
types (PascalCase) with camelCase leaves; digit-leading segments get a `_` prefix; keywords are
backtick-escaped; collisions get numeric suffixes. All warned.

Formula rendering: math → CSS `calc(…)`, Swift computed `static var`, Kotlin `get() =`;
`$mix` → `color-mix(in oklab, …)` / generated `Color.mix(…)` helper / `Color.lerp(…)`;
`$alpha` → `color-mix(… transparent)` / `.opacity(…)` / `.copy(alpha = …)`;
`$darken`/`$lighten` → CSS relative colors (`oklch(from …)`) / generated helpers.
Tokens without provenance render as literals — arbitrary Figma files degrade gracefully.

---

## 5. Conformance

- **DTCG-exact**: the tree — tokens, groups, typed values (`color` object form, `dimension`,
  `number`, `fontFamily`, `fontWeight`), `{dot.path}` aliases, `$extensions` payload.
- **Profile extensions** (schema only, documented here): `$variants`, `$axes`, `$family`,
  root `version`/`name`/`roles`, `string`/`boolean` value types (also used in the tree — Figma
  requires them; DTCG has no such types yet).
- **Documented non-conformances**: the `tokens.json` filename (spec recommends `.tokens.json`);
  Figma-derived names containing `{ } . $` (warned at the mapping boundary).

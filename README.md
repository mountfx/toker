# token-schema

Design tokens as a plain JSON tree — aliases become `$path` references, opacity overrides on aliased colors become `alpha` modifiers.

## The notation

A token tree is groups all the way down. Leaves are literals or references:

| Value | Meaning |
| --- | --- |
| `"#1a3340"`, `12`, `true` | literals (hex colors use 8 digits `#rrggbbaa` when alpha < 1) |
| `{ "$path": "Color/neutral/900" }` | reference to another token — paths use `/` and match figma's own variable addresses exactly (`Collection/name`) |
| `{ "$path": "Color/neutral/900", "alpha": 0.5 }` | reference with an alpha override (0–1) applied on top of the target color |
| `{ "$path": "Color/base", "alpha": { "$path": "Layout/pct" } }` | reference whose **alpha is itself a reference** to a numeric token — its value passes through unchanged (figma reads it as a percentage) |
| `{ "$path": "Radii/radius", "offset": "-4px" }` | reference with a length offset — reserved: the figma plugin neither produces nor consumes offsets yet |
| `{ "description": "…" }` | group metadata |
| `{ "modes": ["Neutral", "Blue"] }` | collection metadata — the mode names; per-mode values below use the mode names as keys |

Collections and variables keep their names **exactly as figma spells them** — case, spaces and everything; `$path` values are the figma aliases verbatim.

## Architecture

Two packages, deliberately separated:

| Package | Responsibility |
| --- | --- |
| `@token-schema/figma-plugin` | **all** knowledge of figma's own structure — reads local variable collections and translates them faithfully to the notation above. Works for every project: no naming conventions, no canonical layers, nothing is skipped (unrepresentable values are exported as-is with a warning). |
| `@token-schema/core` | the notation itself as shared types, plus **schema definitions** — shape contracts the constructor turns into token trees via the target registry. |

## Schema definitions

A schema definition (`packages/core/schema/*.schema.json`) describes the **shape** of a final token tree: the same nesting as the notation, with type descriptors instead of values — `"color" | "number" | "string" | "boolean"` for literals, `{$ref: …}` for references, mode maps for per-mode tokens.

Two reserved constructs:

- **`schemes`** on a collection declares the *shape* of scheme groups (`steps: [50, …, 950]`) — **not** which schemes exist. Scheme names and palettes are project data; the constructor generates one group per project scheme.
- **`{role}` templates** in references (`"Color/{primary}/600"`) declare which roles the contract needs. Project data binds each role to an actual scheme (`{"primary": "blue"}`); an unbound role is a constructor error. This is the generic scheme-selection mechanism — any target defines its own roles through its templates, with more or fewer schemes.

`shadcn.schema.json` is the first definition: Color (base + scheme shape), Theme (the 19 shadcn tokens as `-light`/`-dark` variant pairs — the variant dimension lives in the names), Mode (the contract, switching Light/Dark onto the theme pairs — that switch is Mode's whole purpose), Layout and Typography. Literal leaves whose values are shadcn conventions are fixed **in the definition** (`"#ffffff"`, spacing steps, `Inter, ui-sans-serif…`) — a descriptor string is a type keyword (`color|number|string|boolean`) when the value comes from project data, otherwise it is the fixed value.

`nuxt-ui.schema.json` is the second: the same shape for Nuxt UI (ui.nuxt.com) — the seven semantic color roles (`primary`, `secondary`, `success`, `info`, `warning`, `error`, `neutral`) declared by the `{role}` templates and bound by project data exactly like Nuxt UI's own `app.config.ts` `ui.colors`; the text/bg/border tokens map 1:1 from the CSS variables docs (500/400 for role tokens in light/dark), Layout carries the single `--ui-radius` (4px), `--ui-container` (1280px) and `--ui-header-height` (64px). Chart tokens are deliberately excluded — they reference fixed color names that are not guaranteed to exist as project schemes.

`chakra.schema.json` introduces the **wildcard templates** — two forms, expanding one token per bound role: a bare **`*`** in a key or ref stands for the **role name** (`*-subtle-light` → `red-subtle-light`, `Theme/*-border-light`), and brace-wrapped **`{*}`** stands for the role's **bound scheme** (`Color/{*}/100` → `Color/blue/100` when `subtle → blue`). Specific keys override expansions regardless of order. A user mapping an extra role (e.g. `brand → pink`) gets the entire wildcard family generated automatically. Note: every family receives the same step mapping — Chakra's per-family accessibility nuances (e.g. a lighter `yellow` solid for black contrast text) are not expressible yet; a data-driven overrides mechanism is the future path if a project needs it. The Mode side is declared explicitly with the same wildcards — no cross-collection magic.

`radix.schema.json` extends `schemes` with **`alphaSteps`** (radix's hand-tuned `a1…a12` variants, supplied positionally after the solid steps) and **`variants`** (separate light/dark palettes per scheme — the data supplies `{light: […], dark: […]}`, the construct generates `{scheme}-light`/`{scheme}-dark` groups). Two roles — `accent` and `gray`; theme tokens map step-for-step across the palettes; background tokens map to white and gray steps 1–2 (best-known mapping). Chart and high-contrast tokens excluded.

`shadcn-scheme.schema.json` is shadcn with a **Scheme layer**: the five color-scheme-switching token groups (`primary`, `dimmed`, `muted`, `elevated`, `highlighted`, each with a `-foreground`) live in a `Scheme` collection whose figma modes are the data's color schemes — declared with a `*` **mode key** (`"primary-light": { "*": { "$ref": "Color/*/600" } }`), where the value's bare `*` stands for the current scheme's name. The non-switching tokens stay in Theme, and Mode switches Light/Dark across both layers. A `*` mode key therefore implies the collection's modes are the data's schemes — no marker needed.

**Targets are a registry** (`core/src/targets.ts`): a target is a definition plus its roles, split into **required** (referenced by named `{role}` templates — the wiring roles, must be bound) and **optional** (the definition's `roles` list beyond the required set — mapping one generates its wildcard family, leaving it empty skips it). Family tokens whose role is unbound skip like the wildcards they override. The plugin's Generate section renders the required fields plus, when the target declares optional roles, a free-form input (`role = scheme` lines) — a new target is one definition file plus one registry entry, no plugin changes. Generation aborts with the issues when anything fails to resolve — broken trees are never imported.

The plugin's **Generate** button drives the constructor: paste your color schemes (one palette per scheme — the exact shape depends on the target's `schemes` declaration) and pick which scheme each required role binds to — the target's `construct` builds the final tree (scheme groups from the steps, role templates and wildcards resolved to `$path` refs, fixed values emitted) and imports it with the same wipe-and-rebuild as Import. Unbound required roles, unknown scheme bindings, wrong step counts and non-hex values are reported as issues, never silently skipped.

## Figma plugin (export + import)

1. Build: `pnpm --filter @token-schema/figma-plugin build`
2. Figma: *Plugins → Development → Import plugin from manifest…* → `packages/figma-plugin/manifest.json`
3. **Export schema** — reads every local variable collection and downloads `token-schema.json`
4. **Import variables** — select a `token-schema.json` and the plugin reconstructs the variables: collections and modes are created, variables with the inferred types are created, aliases are wired as variable references, and `{$path, alpha}` refs become native composed colors (`{color: alias, opacity: alpha × 100}` — falling back to a plain alias on older Figma runtimes)

Import **replaces everything**: every local variable collection in the file is deleted first, then rebuilt from the selected file. Variable **types** are inferred from the values (hex → COLOR, number → FLOAT, boolean → BOOLEAN, string → STRING; references resolve through the chain). Numeric `alpha` values are converted from the 0–1 fraction to composed percentages at the boundary; referenced `alpha`s pass the target variable's value through unchanged, and unreferenced/broken alpha references degrade to plain aliases with a warning. Per-mode values are recognized by the collection's `modes` metadata — leaf objects whose keys all belong to that mode set are mode maps, anything else is nested variable names (this is why the `modes` key is part of the notation: `{50: …, 100: …}` cannot be told apart from a mode map otherwise).

**Ordering**: the original creation order is not preserved — collections and variables are created in a deterministic natural-sorted order instead. Names compare segment-wise (`a/b/c` splits on `/`); within a segment, digit chunks compare numerically (`neutral/50` before `neutral/100`), non-digit chunks lexically, digits before letters (`radii/2xl` before `radii/lg`); numeric ties fall back to lexical order.

### Translation rules

- Collection → top-level key with the collection's exact name; variable name `a/b-c` → nested groups
- `VARIABLE_ALIAS` → `{ $path: 'Collection/var/name' }` — the figma alias, verbatim
- `VariableComposedColor` (an aliased color with an opacity override) → `{ $path, alpha }`;
  composed `opacity` uses **percentage** units (6 = 6%) and maps to the 0–1 `alpha` fraction;
  an `opacity` that aliases a numeric variable is **preserved as an alpha reference**
  (`alpha: { $path: … }`) — two independent references, resolved per mode inside figma.
  The one exception: a *literal* color can only pair with an aliased opacity (figma's own
  constraint), so the reference is resolved and baked into the hex for that shape.
- Literal color + opacity → 8-digit hex (the color's own alpha, if any, multiplies the override)
- Modes: if every mode holds the same value it collapses to one; otherwise the mode names
  (as figma spells them) become the keys

### Diagnostics

The status line reports what was found — `N refs, N composed colors, N literals`:

- **`composed: 0` while your file has opacity overrides on aliased colors** → your Figma
  runtime is not returning `VariableComposedColor` values — update the desktop app. This is the
  one thing the plugin cannot read; everything else is a plain variable read.
- Warnings never remove content: name collisions, unresolvable opacity aliases and unsupported
  shapes are exported as-is and reported.

### Known boundary

Opacity set on a referenced token in Figma's variables-table UI is not persisted to variable
values — the `VariableAlias` type is a bare pointer with no opacity field. Alpha survives export
only when baked into the variable value (`VariableComposedColor` or an RGBA literal).

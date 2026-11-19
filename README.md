# token-schema

Design tokens as a plain JSON tree — aliases become `$path` references, opacity overrides on aliased colors become `alpha` modifiers.

## The notation

A token tree is groups all the way down. Leaves are literals or references:

| Value | Meaning |
| --- | --- |
| `"#1a3340"`, `12`, `true` | literals (hex colors use 8 digits `#rrggbbaa` when alpha < 1) |
| `{ "$path": "color.neutral.900" }` | reference to another token by its dotted path |
| `{ "$path": "color.neutral.900", "alpha": 0.5 }` | reference with an alpha override (0–1) applied on top of the target color |
| `{ "$path": "radii.radius", "offset": "-4px" }` | reference with a length offset |
| `{ "description": "…" }` | group metadata |
| `{ "modes": ["Neutral", "Blue"] }` | collection metadata — the mode names; per-mode values below use lowercased mode names as keys |

## Architecture

Two packages, deliberately separated:

| Package | Responsibility |
| --- | --- |
| `@token-schema/figma-plugin` | **all** knowledge of figma's own structure — reads local variable collections and translates them faithfully to the notation above. Works for every project: no naming conventions, no canonical layers, nothing is skipped (unrepresentable values are exported as-is with a warning). |
| `@token-schema/core` | the notation itself as shared types. Currently logic-free. In a later iteration this package will construct structures from a schema and emit them to other formats. |

## Figma plugin (export + import)

1. Build: `pnpm --filter @token-schema/figma-plugin build`
2. Figma: *Plugins → Development → Import plugin from manifest…* → `packages/figma-plugin/manifest.json`
3. **Export schema** — reads every local variable collection and emits the tree; copy the JSON into your token schema
4. **Import variables** — paste a token tree JSON and the plugin reconstructs the variables: collections and modes are created, variables with the inferred types are created or updated, aliases are wired as variable references, and `{$path, alpha}` refs become native composed colors (`{color: alias, opacity: alpha × 100}` — falling back to a plain alias on older Figma runtimes)

Import is an idempotent reconstruction: variables that exist in Figma but not in the pasted tree are deleted. Variable **types** are inferred from the values (hex → COLOR, number → FLOAT, boolean → BOOLEAN, string → STRING; references resolve through the chain). Per-mode values are recognized by the collection's `modes` metadata — leaf objects whose keys all belong to that mode set are mode maps, anything else is nested variable names (this is why the `modes` key is part of the notation: `{50: …, 100: …}` cannot be told apart from a mode map otherwise).

### Translation rules

- Collection → camelCase top-level key; variable name `a/b-c` → nested groups
- `VARIABLE_ALIAS` → `{ $path: 'collectionKey.var.path' }`
- `VariableComposedColor` (an aliased color with an opacity override) → `{ $path, alpha }`;
  composed `opacity` uses **percentage** units (6 = 6%) and maps to the 0–1 `alpha` fraction;
  an `opacity` that aliases a numeric variable is resolved to that variable's value
- Literal color + opacity → 8-digit hex (the color's own alpha, if any, multiplies the override)
- Modes: if every mode holds the same value it collapses to one; otherwise the lowercased mode
  names become the keys

### Diagnostics

The status line reports what was found — `N refs, N composed colors, N literals`:

- **`composed: 0` while your file has opacity overrides on aliased colors** → your Figma
  runtime is not returning `VariableComposedColor` values — update the desktop app. This is the
  one thing the plugin cannot read; everything else is a plain variable read.
- Warnings never remove content: name collisions, unresolvable opacity aliases and unsupported
  shapes are exported as-is and reported.
- **Copy extracted variables** dumps the raw read of every collection — share it when the mapping
  misses something.

### Known boundary

Opacity set on a referenced token in Figma's variables-table UI is not persisted to variable
values — the `VariableAlias` type is a bare pointer with no opacity field. Alpha survives export
only when baked into the variable value (`VariableComposedColor` or an RGBA literal).

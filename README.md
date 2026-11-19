# token-schema

A design-token pipeline with three parts:

1. **Schema** — a pure token tree: nested groups, values (inline literals or `color`/`number`/`string` placeholders), and path references (`{$ref}`). The tree *is* the contract — the unreferenced variant-keyed node defines the final token set.
2. **Compiler** — `generate(schema, { data })` materializes the tree (placeholders filled from mirrored data, references resolved with provenance chains, variant contexts inherited) and projects it to:
   - **Tailwind v4 / shadcn-ready CSS** (`:root`/`.dark` + `@theme inline`)
   - **Figma variables JSON** (collections, modes, alias wiring)
   - **`tokens.json`** + **`tokens.resolved.json`** (agent- and integration-facing)
   - **`AGENTS.md`** (the token contract for AI coding agents)
3. **Figma plugin** — imports `figma.json` (real variables, modes, `$ref` wiring) and exports file variables back to a token tree schema.

The engine is generic: no shadcn knowledge in code. `shadcn.schema.json` is a complete, self-contained schema — a different target (Material, Swift-flavored, free-form) is just a different tree.

## The grammar (complete)

```jsonc
{
  "color": {
    "schemes": { "brand": { "50": "color", ..., "950": "color" }, "ocean": { ... } },
    "natural": { "50": "color", ..., "950": "color" },
    "static": { "white": "#ffffff", "black": "#000000" }
  },
  "theme":  { "surface": { "light": {"$ref": "color.neutral.50"}, "dark": {"$ref": "color.neutral.950"} } },
  "scheme": {
    "primary": {
      "light": {
        "brand": { "$ref": "color.brand.600" },
        "ocean": { "$ref": "color.ocean.600" }
      },
      "dark": {
        "brand": { "$ref": "color.brand.400" },
        "ocean": { "$ref": "color.ocean.400" }
      }
    }
  },
  "mode":   { "primary": {"$ref": "scheme.primary"} },
  "radii":  { "radius": "1rem", "radius-sm": {"$base": "radii.radius", "$offset": "-4px"} },
  "typography": { "font-sans": "Inter", "text-sm": "0.875rem" }
}
```

| Construct | Meaning |
| --- | --- |
| nested objects | groups — any depth, any names (`natural.50` is just a path) |
| `"#7c3aed"` / `"1rem"` / `16` | inline literal (hex → color, length → number, else string) |
| `"color"` / `"number"` / `"string"` | typed placeholder — filled from `data.json`, which **mirrors the placeholder subtrees shape-for-shape** |
| `{ "light": …, "dark": … }` | variant-keyed token — the keys *are* the variant axis (inferred from the sink node); optional `description` key feeds AGENTS.md |
| `{ "$path": "a.b.c[.variant]" }` | path reference — inherits the current variant when the target is variant-keyed; explicit key allows cross-variant refs; cycles rejected |
| `{ "$path": …, "alpha": 0..1 }` | color reference with alpha — composes per context (`oklch(L C H / α)`); Figma exports the color variable + a `<name>-alpha` FLOAT pair |
| `{ "$path": …, "offset": "-4px" }` | length reference with offset — composes base ± offset (radii derivation) |
| **scheme-map** `{ "brand": value, "ocean": value }` | a value keyed by the switchable scales — one value per color scheme; entries may be refs (with modifiers) or literals; every scheme must be defined (full coverage). Nested inside variant values or as bare token values |
| `{$base, $offset}` | derived token — CSS `calc(var(--base) ± offset)`, Figma computed literal |

## Compiler inference (no output concerns in the schema)

| Rule | Result |
| --- | --- |
| Top-level node referenced by no other top-level node | **exposed**: published |
| The exposed node that expands variant-keyed tokens | **contract layer**: one Figma mode per variant (Light/Dark), tokens drive CSS/AGENTS/tokens.json, `hiddenFromPublishing = false` |
| Nodes containing scheme-maps (perScheme values) | Figma collection with one mode per scheme (the Scheme switch); CSS uses the first scheme (default) |
| Everything else | hidden single-mode machinery collections |
| Variant keys anywhere | non-sink tokens flatten to `name-<variant>` variables internally — the two-toggle Figma system (Scheme × Mode) falls out of the tree |

Validation is coherence only: refs resolve, variant keys complete and consistent, all scheme-maps share one key set (the scheme axis, full coverage required), data mirrors placeholders exactly.

## Usage

```bash
pnpm install && pnpm build && pnpm test
pnpm --filter @token-schema/cli build

node packages/cli/dist/index.js init -o .
# edit shadcn.schema.json + data.json, then:
node packages/cli/dist/index.js build --schema shadcn.schema.json --data data.json -o tokens
# → tokens/globals.css  tokens/figma.json  tokens/tokens.json  tokens/AGENTS.md  tokens/tokens.resolved.json

node packages/cli/dist/index.js validate --schema shadcn.schema.json --data data.json
node packages/cli/dist/index.js lint src/ --schema shadcn.schema.json --data data.json
```

### Figma plugin

1. Build: `pnpm --filter @token-schema/figma-plugin build`
2. Figma: *Plugins → Development → Import plugin from manifest…* → `packages/figma-plugin/manifest.json`
3. **Import variables**: pick `tokens/figma.json` — creates `Color → Theme → Scheme → Mode → Radii → …` collections with modes and `$ref` wiring (the plugin resolves each ref to a variable by probing the file: grouped `a/b/c` first, flattened `a/b-c` second; idempotent re-imports update values and remove stale variables)
4. **Export schema**: reads the file's local variables and reconstructs a token tree (color values inlined, per-scheme values reconstructed as scheme-maps) — roundtrip verified by `test/export-roundtrip.test.ts`

### Alpha and composed colors

Figma exposes authored `color + opacity` values as `VariableComposedColor` — an aliased color variable
plus a separate opacity. The pipeline handles all three shapes:

- `{$path, alpha}` refs emit natively: the importer writes `VariableComposedColor`
  (`{color: VARIABLE_ALIAS, opacity: alpha × 100}`), so Figma's variables table shows the alias +
  opacity chip. Composed emission always targets an **alpha-free base variable** — if the reference
  chain stacks alpha modifiers, the materializer falls back to a composed 8-bit hex literal instead
  (otherwise the alpha would be applied twice).
- `VariableComposedColor` values export back as alpha modifiers: opacity uses **percentage units**
  (6 = 6%) and maps to the schema's 0–1 `alpha` fraction; an `opacity` that aliases a numeric
  variable is resolved to that variable's value (percent / 100).
- Pre-alpha files that stored composed hex + a separate `<name>-alpha` FLOAT pair keep working:
  the reverse mapper reconstructs `{$path, alpha}` from the pair.

Opacity set on a referenced token **in Figma's variables-table UI is not persisted to variable
values** — the Plugin API's `VariableAlias` is a bare pointer with no opacity field. Alpha survives
export only when baked into the variable value (composed or RGBA) or expressed as a
`VariableComposedColor`.

5. Manual test checklist:
   - Scheme collection has one mode per scheme; Mode collection has Light/Dark
   - `Scheme/primary-light` shows different alias per mode column; `Scheme/background-light` shows the same alias
   - `Mode/primary` Light → `Scheme/primary-light`, Dark → `Scheme/primary-dark`
   - Bind a frame to `Mode/primary`, flip Mode → Dark and Scheme → Ocean: the fill follows the alias chain
   - Color/Theme/Scheme hidden from publishing; contract + group collections publishable

## Agent workflow

Figma variable names, CSS variables and Tailwind classes share one canonical vocabulary (`Mode/primary` ↔ `--primary` ↔ `bg-primary`):

1. Read the design via **Figma Dev Mode MCP** — fills expose their variable names.
2. Read **`AGENTS.md`** — the contract table (with schema descriptions), groups vocabulary, hard rules (no raw colors, no invented tokens).
3. Emit Tailwind classes mapped from variable names.
4. **`token-schema lint`** fails on raw color literals and unknown CSS variables — drift is mechanical, not aspirational.

Need a new token? Edit the schema tree and regenerate — the wiring rebuilds everywhere.

## Packages

| Package | Purpose |
| --- | --- |
| `@token-schema/core` | tree grammar (zod), materializer, emitters, reverse mapper |
| `@token-schema/cli` | `token-schema init \| build \| validate \| lint` |
| `@token-schema/figma-plugin` | imports figma.json / exports token tree |

## Deliberate limitations (v2)

- CSS resolves one default scheme (first scheme key); scheme switching in CSS is a future projection.
- Uniform-key groups are inferred as variant axes — a group of tokens that coincidentally shares key sets with the variant axis must be restructured.
- No Tokens Studio export; sidebar/chart shadcn tokens not in the reference schema.
- `lint` checks raw colors + unknown CSS variables only (Tailwind class scanning intentionally omitted).

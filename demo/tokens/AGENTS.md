# Design tokens

This project uses a generated token system (source: `tokens.schema.json`, regenerate with the token-schema CLI). All colors are exposed as Tailwind v4 theme colors, CSS variables, and Figma variables with identical names.

## Layers

- **Color** — raw scales and statics. Never use directly.
- **Theme** — semantic colors referencing Color (defined per light/dark). Internal.
- **Scheme** — switchable color schemes (brand, ocean); tokens are `<name>-light` / `<name>-dark` pairs. Internal.
- **Mode** — the final, shadcn-compatible token set. Bind to these in Figma, use these in code.

## shadcn contract (required tokens)

Components from shadcn registries expect exactly these token names. All of them exist — use them, do not create alternatives.

| Token | Meaning |
| --- | --- |
| `background` | Page background |
| `foreground` | Default text color |
| `card` | Card surface |
| `card-foreground` | Card text color |
| `popover` | Popover surface |
| `popover-foreground` | Popover text color |
| `primary` | Primary action color |
| `primary-foreground` | Text on primary |
| `secondary` | Secondary action color |
| `secondary-foreground` | Text on secondary |
| `muted` | Muted surface |
| `muted-foreground` | Muted text color |
| `accent` | Accent / hover surface |
| `accent-foreground` | Accent text color |
| `destructive` | Destructive action color |
| `destructive-foreground` | Text on destructive |
| `border` | Default border color |
| `input` | Input border color |
| `ring` | Focus ring color |

## Project extension tokens

Additional semantic surfaces defined by this project. Prefer them over inventing new tokens.

| Token | |
| --- | --- |
| `dimmed` | project extension |
| `dimmed-foreground` | project extension |
| `elevated` | project extension |
| `elevated-foreground` | project extension |

## Non-color tokens

### radii

| Token | Value |
| --- | --- |
| `radius` | `1rem` |
| `radius-sm` | `0.75rem` |
| `radius-md` | `0.875rem` |
| `radius-lg` | `1rem` |
| `radius-xl` | `1.25rem` |

### typography

| Token | Value |
| --- | --- |
| `font-sans` | `Inter, ui-sans-serif, system-ui, sans-serif` |
| `font-mono` | `ui-monospace, SFMono-Regular, Menlo, monospace` |
| `text-xs` | `0.75rem` |
| `text-sm` | `0.875rem` |
| `text-base` | `1rem` |
| `text-lg` | `1.125rem` |
| `text-xl` | `1.25rem` |
| `text-2xl` | `1.5rem` |

### layout

| Token | Value |
| --- | --- |
| `spacing-2` | `0.5rem` |
| `spacing-4` | `1rem` |
| `spacing-8` | `2rem` |
| `container-sm` | `640px` |
| `container-md` | `768px` |
| `container-lg` | `1024px` |

## Rules

1. Never hardcode colors (hex, oklch, rgb, hsl). Use tokens only.
2. Never invent token names that are not listed above.
3. Need a new token? Edit `tokens.schema.json` and regenerate — do not patch CSS by hand.
4. Components from shadcn registries are pre-wired to the contract tokens; they work without changes.
5. In Figma, bind fills to the **Mode** collection (and single-mode collections like Radii/Typography/Layout). Never bind to Color/Theme/Scheme.

## Mapping

| Figma variable | CSS variable | Tailwind |
| --- | --- | --- |
| `Mode/primary` | `--primary` | `bg-primary` / `text-primary` |
| `Mode/muted-foreground` | `--muted-foreground` | `text-muted-foreground` |
| `Mode/border` | `--border` | `border-border` |
| `Radii/radius-lg` | `--radius-lg` | `rounded-lg` |

Example component wiring: a primary button is `bg-primary text-primary-foreground rounded-lg`; a de-emphasized panel is `bg-dimmed text-dimmed-foreground` (or `bg-muted text-muted-foreground`).

Example: `bg-primary text-primary-foreground` is the canonical primary-action pairing.

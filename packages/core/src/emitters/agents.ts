import type { Materialized } from '../materialize'

export function emitAgentsMd(m: Materialized): string {
  const lines: string[] = []

  lines.push('# Design tokens')
  lines.push('')
  lines.push('This project uses a generated token system (source: `shadcn.schema.json`, regenerate with the token-schema CLI). All colors are exposed as Tailwind v4 theme colors, CSS variables, and Figma variables with identical names.')
  lines.push('')
  lines.push('## Contract tokens')
  lines.push('')
  lines.push('Components from shadcn registries expect exactly these token names. All of them exist — use them, do not create alternatives.')
  lines.push('')
  lines.push('| Token | Meaning |')
  lines.push('| --- | --- |')
  for (const [name, token] of Object.entries(m.contract.tokens)) {
    lines.push(`| \`${name}\` | ${token.description ?? 'project token'} |`)
  }
  lines.push('')
  lines.push('## Non-color tokens')
  lines.push('')
  for (const [group, tokens] of Object.entries(m.groups)) {
    lines.push(`### ${group}`)
    lines.push('')
    lines.push('| Token | Value |')
    lines.push('| --- | --- |')
    for (const [path, value] of Object.entries(tokens)) {
      const display = value.kind === 'FLOAT' && value.raw === undefined ? `${value.value}px` : (value.raw ?? String(value.value))
      lines.push(`| \`${path.split('.').slice(1).join('-')}\` | \`${display}\` |`)
    }
    lines.push('')
  }
  lines.push('## Rules')
  lines.push('')
  lines.push('1. Never hardcode colors (hex, oklch, rgb, hsl). Use tokens only.')
  lines.push('2. Never invent token names that are not listed above.')
  lines.push('3. Need a new token? Edit `shadcn.schema.json` and regenerate — do not patch CSS by hand.')
  lines.push('4. Components from shadcn registries are pre-wired to the contract tokens; they work without changes.')
  lines.push('5. In Figma, bind fills to the contract collection (and published group collections). Never bind to hidden machinery collections.')
  lines.push('')
  lines.push('## Mapping')
  lines.push('')
  lines.push('| Figma variable | CSS variable | Tailwind |')
  lines.push('| --- | --- | --- |')
  lines.push('| `Mode/primary` | `--primary` | `bg-primary` / `text-primary` |')
  lines.push('| `Mode/muted-foreground` | `--muted-foreground` | `text-muted-foreground` |')
  lines.push('| `Mode/border` | `--border` | `border-border` |')
  lines.push('| `Radii/radius-lg` | `--radius-lg` | `rounded-lg` |')
  lines.push('')
  lines.push('Example: a primary button is `bg-primary text-primary-foreground rounded-lg`; a de-emphasized panel is `bg-dimmed text-dimmed-foreground`.')
  lines.push('')

  return lines.join('\n')
}

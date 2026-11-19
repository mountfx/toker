import type { TokenTree, TokenValue } from '@token-schema/core'
import type { FigmaAliasValue, FigmaCollection, FigmaOutput, FigmaValue } from './figma-types'

export interface ExportStats {
  aliases: number
  composed: number
  literals: number
}

export interface ExportResult {
  tree: TokenTree
  warnings: string[]
  stats: ExportStats
}

interface Node {
  [key: string]: Node | TokenValue | undefined
}

function isNode(v: Node[string]): v is Node {
  return typeof v === 'object' && v !== null && !('$path' in v)
}

export function camelCase(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim()
  if (!cleaned) return 'tokens'
  const parts = cleaned.split(' ')
  const first = parts[0].charAt(0).toLowerCase() + parts[0].slice(1)
  return [first, ...parts.slice(1).map(p => p.charAt(0).toUpperCase() + p.slice(1))].join('')
}

function insert(tree: Node, segments: string[], value: TokenValue, warnings: string[], label: string): void {
  let current: Node = tree
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    if (current[key] !== undefined && !isNode(current[key])) {
      warnings.push(
        `${label}: "${segments.slice(0, i + 1).join('/')}" is both a value and a group — the value is replaced by the group`
      )
    }
    if (!isNode(current[key])) current[key] = {}
    current = current[key] as Node
  }
  const last = segments[segments.length - 1]
  if (current[last] !== undefined) {
    warnings.push(`${label}: duplicate token "${segments.join('/')}" — the last one wins`)
  }
  current[last] = value
}

function alphaByteHex(hex: string, alpha: number): string {
  const byte = Math.round(alpha * 255).toString(16).padStart(2, '0')
  if (byte === 'ff') return hex.slice(0, 7)
  return `#${hex.replace('#', '').slice(0, 6)}${byte}`
}

function isAliasValue(v: unknown): v is FigmaAliasValue {
  return typeof v === 'object' && v !== null && '$alias' in v
}

function isComposedValue(v: unknown): v is { color: FigmaValue; opacity: FigmaValue } {
  return (
    typeof v === 'object' && v !== null &&
    'color' in v && 'opacity' in v && !('$path' in v) && !('$alias' in v)
  )
}

interface Ctx {
  label: string
  collections: FigmaCollection[]
  mode: string
  warnings: string[]
  stats: ExportStats
}

function refPathOf(alias: FigmaAliasValue, ctx: Ctx): TokenValue {
  const slash = alias.$alias.indexOf('/')
  if (slash <= 0) {
    ctx.warnings.push(`${ctx.label}: alias "${alias.$alias}" has no collection prefix — exported as-is`)
    return { $path: camelCase(alias.$alias) }
  }
  const collectionName = alias.$alias.slice(0, slash)
  const rest = alias.$alias.slice(slash + 1).split('/').join('.')
  return { $path: `${camelCase(collectionName)}.${rest}` }
}

function resolveOpacityAlias(alias: string, ctx: Ctx): number | null {
  const slash = alias.indexOf('/')
  if (slash <= 0) return null
  const collection = ctx.collections.find(c => c.name === alias.slice(0, slash))
  if (!collection) return null
  const varName = alias.slice(slash + 1)
  const target = collection.variables.find(v => v.name === varName)
  if (!target) return null
  const key = Object.keys(target.values).find(k => k.toLowerCase() === ctx.mode.toLowerCase())
  const value = key !== undefined ? target.values[key] : Object.values(target.values)[0]
  return typeof value === 'number' ? value / 100 : null
}

function composedToToken(composed: { color: FigmaValue; opacity: FigmaValue }, ctx: Ctx): TokenValue {
  let alpha: number | { $path: string } | null = null
  if (typeof composed.opacity === 'number') {
    alpha = composed.opacity / 100
  } else if (isAliasValue(composed.opacity)) {
    // preserve the reference — figma resolves the aliased numeric variable
    // per mode, which is more faithful than baking a resolved number
    alpha = refPathOf(composed.opacity, ctx) as { $path: string }
  } else {
    ctx.warnings.push(`${ctx.label}: unsupported composed opacity — exported without alpha`)
  }
  const color = composed.color
  if (isAliasValue(color)) {
    const ref = refPathOf(color, ctx) as { $path: string }
    return alpha !== null ? { $path: ref.$path, alpha } : ref
  }
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(color)) {
    // figma's own constraint: a literal color can only pair with an aliased
    // opacity — the reference is resolved and baked into the hex, there is
    // no reference-preserving representation for this shape
    let resolved: number | null = null
    if (typeof composed.opacity === 'number') {
      resolved = composed.opacity / 100
    } else if (isAliasValue(composed.opacity)) {
      resolved = resolveOpacityAlias((composed.opacity as FigmaAliasValue).$alias, ctx)
      if (resolved === null) {
        ctx.warnings.push(`${ctx.label}: composed opacity references an unresolvable or non-numeric variable — exported without alpha`)
      }
    }
    const baseAlpha = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1
    const finalAlpha = resolved === null ? baseAlpha : resolved * baseAlpha
    return alphaByteHex(color, finalAlpha)
  }
  ctx.warnings.push(`${ctx.label}: unsupported composed color — exported as-is`)
  return color as TokenValue
}

function valueToToken(value: FigmaValue, ctx: Ctx): TokenValue {
  if (isAliasValue(value)) {
    ctx.stats.aliases++
    return refPathOf(value, ctx)
  }
  if (isComposedValue(value)) {
    ctx.stats.composed++
    return composedToToken(value, ctx)
  }
  ctx.stats.literals++
  return value
}

function modeValuesToToken(values: Record<string, FigmaValue>, modes: string[], ctx: Ctx): TokenValue | undefined {
  const converted: Record<string, TokenValue> = {}
  for (const mode of modes) {
    const raw = values[mode]
    if (raw === undefined) continue
    converted[mode.toLowerCase()] = valueToToken(raw, { ...ctx, mode })
  }
  const keys = Object.keys(converted)
  if (keys.length === 0) return undefined
  if (keys.length === 1 || keys.every(k => JSON.stringify(converted[k]) === JSON.stringify(converted[keys[0]]))) {
    return converted[keys[0]]
  }
  const out: Record<string, TokenValue> = {}
  for (const k of keys) out[k] = converted[k]
  return out as unknown as TokenValue
}

export function exportTokenTree(figma: FigmaOutput): ExportResult {
  const warnings: string[] = []
  const stats: ExportStats = { aliases: 0, composed: 0, literals: 0 }
  const tree: Node = {}

  for (const collection of figma.collections) {
    const collectionKey = camelCase(collection.name)
    for (const variable of collection.variables) {
      const label = `${collectionKey}/${variable.name}`
      const value = modeValuesToToken(variable.values, collection.modes, {
        label,
        collections: figma.collections,
        mode: collection.modes[0] ?? '',
        warnings,
        stats
      })
      if (value === undefined) {
        warnings.push(`${label}: has no values in any mode, skipped`)
        continue
      }
      insert(tree, [collectionKey, ...variable.name.split('/').map(s => s.trim())], value, warnings, label)
    }
    if (!isNode(tree[collectionKey])) tree[collectionKey] = {}
    const collectionNode = tree[collectionKey] as Record<string, unknown>
    if (collectionNode.modes !== undefined) {
      warnings.push(`${collectionKey}: a variable named "modes" is overwritten by the collection's modes metadata`)
    }
    collectionNode.modes = [...collection.modes]
  }

  return { tree: tree as TokenTree, warnings, stats }
}

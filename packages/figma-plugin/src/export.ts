import { EXT_KEY, isColorValue, isHex, hexToColor, segmentsToPointer, type Color, type ResolverDocument, type ResolverSet, type ResolverModifier, type TokenSource } from '@token-schema/core'
import { isAliasValue, isComposedValue, type FigmaCollection, type FigmaOutput, type FigmaVariable } from './figma-types'

/**
 * Figma → DTCG resolver document.
 *
 * Collections with one mode → sets (inline tokens).
 * Collections with multiple modes → modifiers (contexts keyed by mode names).
 * Aliases → `{dot.path}` strings. Composed colors → property-level component refs.
 */

const HEX_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

export interface ExportStats {
  aliases: number
  composed: number
  literals: number
}

export interface ExportResult {
  document: ResolverDocument
  warnings: string[]
  stats: ExportStats
}

export function exportResolverDoc(figma: FigmaOutput): ExportResult {
  const warnings: string[] = []
  const stats: ExportStats = { aliases: 0, composed: 0, literals: 0 }
  const doc: ResolverDocument = {
    version: '2025.10',
    name: 'Design Tokens',
    sets: {},
    modifiers: {},
    resolutionOrder: []
  }

  for (const collection of figma.collections) {
    const modeNames = collection.modes
    if (collection.name.startsWith('$')) continue
    if (modeNames.length <= 1) {
      // a set — inline the tokens
      const tokens: Record<string, unknown> = {}
      for (const variable of collection.variables) {
        const segments = variable.name.split('/')
        const raw = variable.values[collection.modes[0]]
        if (raw === undefined) continue
        checkRoundTrip(variable.name, `${collection.name}/${variable.name}`, warnings)
        insertToken(tokens, segments, tokenValue(raw, { collections: figma.collections, warnings, stats }, `${collection.name}/${variable.name}`), variable)
      }
      doc.sets![collection.name] = { sources: [tokens] }
    } else {
      // a modifier — contexts keyed by mode names
      const contexts: Record<string, TokenSource[]> = {}
      for (const mode of collection.modes) {
        const tokens: Record<string, unknown> = {}
        for (const variable of collection.variables) {
          const segments = variable.name.split('/')
          const raw = variable.values[mode] ?? variable.values[collection.modes[0]]
          if (raw === undefined) continue
          checkRoundTrip(variable.name, `${collection.name}/${variable.name} (${mode})`, warnings)
          insertToken(tokens, segments, tokenValue(raw, { collections: figma.collections, warnings, stats }, `${collection.name}/${variable.name} (${mode})`), variable)
        }
        contexts[mode] = [tokens]
      }
      doc.modifiers![collection.name] = { contexts }
    }
    if (modeNames.length > 1) {
      doc.resolutionOrder.push({ $ref: `#/modifiers/${collection.name}` })
    } else {
      doc.resolutionOrder.push({ $ref: `#/sets/${collection.name}` })
    }
  }

  // fix resolutionOrder: sets before modifiers
  const sets = doc.resolutionOrder.filter(r => r.$ref.startsWith('#/sets/'))
  const mods = doc.resolutionOrder.filter(r => r.$ref.startsWith('#/modifiers/'))
  doc.resolutionOrder = [...sets, ...mods]

  return { document: doc, warnings, stats }
}

/** dots are the alias path separator — a name containing one cannot round-trip */
function checkRoundTrip(name: string, label: string, warnings: string[]): void {
  if (name.includes('.')) {
    warnings.push(`${label}: figma name "${name}" cannot round-trip through DTCG alias paths (dots are separators) — exported as-is`)
  }
}

/**
 * figma variable types → DTCG $type values. figma numbers are unitless, so a
 * FLOAT exports as `number` — dimension-ness (and its unit) is not recoverable
 * from figma and must be re-declared by the schema.
 */
function figmaTypeToDtcg(type: FigmaVariable['type'] | undefined): string {
  switch (type) {
    case 'COLOR': return 'color'
    case 'BOOLEAN': return 'boolean'
    case 'STRING': return 'string'
    case 'FLOAT': return 'number'
    default: return 'string'
  }
}

function insertToken(tokens: Record<string, unknown>, segments: string[], value: unknown, variable?: FigmaVariable): void {
  let current = tokens
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    if (typeof current[key] !== 'object' || current[key] === null) current[key] = {}
    current = current[key] as Record<string, unknown>
  }
  const last = segments[segments.length - 1]
  const token: Record<string, unknown> = { $type: figmaTypeToDtcg(variable?.type), $value: value }
  if (variable?.description) token.$description = variable.description
  current[last] = token
}

interface ExtractCtx {
  collections: FigmaCollection[]
  warnings: string[]
  stats: ExportStats
}

function tokenValue(raw: unknown, ctx: ExtractCtx, label: string): unknown {
  if (isAliasValue(raw)) {
    ctx.stats.aliases++
    const dotPath = raw.$alias.split('/').join('.')
    return `{${dotPath}}`
  }
  if (isComposedValue(raw)) {
    ctx.stats.composed++
    const colorPart = raw.color
    const opacityPart = raw.opacity
    if (isAliasValue(colorPart)) {
      const dotPath = colorPart.$alias.split('/').join('.')
      if (typeof opacityPart === 'number') {
        return { colorSpace: 'srgb', components: { $ref: `#/${colorPart.$alias}/$value/components` }, alpha: opacityPart / 100 }
      }
      if (isAliasValue(opacityPart)) {
        return { colorSpace: 'srgb', components: { $ref: `#/${colorPart.$alias}/$value/components` }, alpha: { $ref: `#/${opacityPart.$alias}/$value` } }
      }
      ctx.warnings.push(`${label}: unsupported composed opacity`)
      return `{${dotPath}}`
    }
    const native = isColorValue(colorPart) ? (colorPart as Color) : undefined
    if (typeof colorPart === 'string' && HEX_RE.test(colorPart)) {
      const base = hexToColor(colorPart)
      let resolved: number | null = null
      if (typeof opacityPart === 'number') resolved = opacityPart / 100
      else if (isAliasValue(opacityPart)) {
        resolved = resolveOpacityAlias(opacityPart.$alias, ctx)
        if (resolved === null) ctx.warnings.push(`${label}: composed opacity unresolvable`)
      }
      if (base === undefined) {
        ctx.warnings.push(`${label}: invalid hex color in composed value`)
        return colorPart
      }
      const finalAlpha = resolved === null ? (base.alpha ?? 1) : resolved * (base.alpha ?? 1)
      return finalAlpha < 1 ? { ...base, alpha: finalAlpha } : { ...base, alpha: undefined }
    }
    if (native !== undefined) {
      // component-native composed color — apply the opacity directly
      let resolved: number | null = null
      if (typeof opacityPart === 'number') resolved = opacityPart / 100
      else if (isAliasValue(opacityPart)) {
        resolved = resolveOpacityAlias(opacityPart.$alias, ctx)
        if (resolved === null) ctx.warnings.push(`${label}: composed opacity unresolvable`)
      }
      const finalAlpha = resolved === null ? (native.alpha ?? 1) : resolved * (native.alpha ?? 1)
      return finalAlpha < 1 ? { ...native, alpha: finalAlpha } : { ...native, alpha: undefined }
    }
    ctx.warnings.push(`${label}: unsupported composed color — exported as-is`)
    return colorPart
  }
  ctx.stats.literals++
  if (typeof raw === 'string' && HEX_RE.test(raw)) return hexToColor(raw)
  if (typeof raw === 'object' && raw !== null && 'r' in raw) {
    const rgba = raw as { r: number; g: number; b: number; a?: number }
    const color: Color = { colorSpace: 'srgb', components: [rgba.r, rgba.g, rgba.b] }
    if (rgba.a !== undefined && rgba.a < 1) color.alpha = rgba.a
    return color
  }
  return raw
}

function resolveOpacityAlias(alias: string, ctx: ExtractCtx): number | null {
  const slash = alias.indexOf('/')
  if (slash <= 0) return null
  const collection = ctx.collections.find(c => c.name === alias.slice(0, slash))
  if (!collection) return null
  const varName = alias.slice(slash + 1)
  const target = collection.variables.find(v => v.name === varName)
  if (!target) return null
  const value = Object.values(target.values)[0]
  return typeof value === 'number' ? value / 100 : null
}

// re-export for code.ts
export { serializeDescription, parseDescription } from './descriptions'

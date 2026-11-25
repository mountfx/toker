import { EXT_KEY, isColorValue, isHexColor, hexToColor, pxToRem, isAliasString, segmentsToPointer, type Color, type ResolverDocument, type ResolverSet, type ResolverModifier, type TokenSource } from '@toker/core'
import { isAliasValue, isComposedValue, type FigmaCollection, type FigmaOutput, type FigmaVariable } from './figma-types'
import { parseDescription } from './descriptions'

/**
 * Figma → DTCG resolver document.
 *
 * Collections with one mode → sets (inline tokens).
 * Collections with multiple modes → modifiers (contexts keyed by mode names).
 * Aliases → `{dot.path}` strings. Composed colors → property-level component refs.
 */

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

/**
 * `profile`: the `dev.toker` extension to write into the exported document's
 * `$extensions` — the export tool's own scales mapping, authored in the
 * plugin UI (§5.2). The export reads nothing an import stored; the two are
 * independent tools.
 */
export function exportResolverDoc(figma: FigmaOutput, profile?: Record<string, unknown>): ExportResult {
  const warnings: string[] = []
  const stats: ExportStats = { aliases: 0, composed: 0, literals: 0 }
  const doc: ResolverDocument = {
    version: '2025.10',
    name: 'Design Tokens',
    sets: {},
    modifiers: {},
    resolutionOrder: [],
    ...(profile !== undefined ? { $extensions: { 'dev.toker': profile } } : {})
  }
  // group paths that gained a $root token through the prefix-collision
  // synthesis — aliases pointing at them re-target the $root form
  const rootedPaths = new Set<string>()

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
        const label = `${collection.name}/${variable.name}`
        checkRoundTrip(variable.name, label, warnings)
        insertToken(tokens, segments, tokenValue(raw, { collections: figma.collections, warnings, stats }, label), label, warnings, variable, rootedPaths)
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
          const label = `${collection.name}/${variable.name} (${mode})`
          checkRoundTrip(variable.name, label, warnings)
          insertToken(tokens, segments, tokenValue(raw, { collections: figma.collections, warnings, stats }, label), label, warnings, variable, rootedPaths)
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

  // aliases pointing at a $root-ed group path re-target the $root form —
  // the group's base is addressed as {path.$root} (format §6.2)
  if (rootedPaths.size > 0) {
    for (const set of Object.values(doc.sets ?? {})) {
      for (const source of set.sources) rewriteRootAliases(source as Record<string, unknown>, rootedPaths)
    }
    for (const modifier of Object.values(doc.modifiers ?? {})) {
      for (const sources of Object.values(modifier.contexts)) {
        for (const source of sources) rewriteRootAliases(source as Record<string, unknown>, rootedPaths)
      }
    }
  }

  return { document: doc, warnings, stats }
}

/** rewrites `{path}` aliases whose target became a $root-ed group path */
function rewriteRootAliases(node: Record<string, unknown>, rooted: Set<string>): void {
  for (const [key, value] of Object.entries(node)) {
    if (key === '$description') continue
    if (typeof value === 'string' && isAliasString(value)) {
      const path = value.slice(1, -1)
      if (rooted.has(path)) node[key] = `{${path}.$root}`
      continue
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      rewriteRootAliases(value as Record<string, unknown>, rooted)
    }
  }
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

function insertToken(
  tokens: Record<string, unknown>,
  segments: string[],
  value: unknown,
  label: string,
  warnings: string[],
  variable?: FigmaVariable,
  rootedPaths?: Set<string>
): void {
  let current = tokens
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    const existing = current[key]
    if (existing !== undefined && (typeof existing !== 'object' || existing === null || '$value' in existing)) {
      // a variable already occupies this path — it becomes the group's root
      // token (format §6.2 $root): the deeper variables nest beside it
      const group: Record<string, unknown> = { $root: existing }
      current[key] = group
      if (rootedPaths !== undefined) rootedPaths.add(segments.slice(0, i + 1).join('.'))
      current = group
      continue
    }
    if (existing === undefined || existing === null || typeof existing !== 'object') current[key] = {}
    current = current[key] as Record<string, unknown>
  }
  const last = segments[segments.length - 1]
  const existing = current[last]
  if (existing !== undefined && typeof existing === 'object' && existing !== null && !('$value' in existing)) {
    // the path is an existing GROUP — this variable becomes its root token
    const parsed = parseDescription(variable?.description)
    const unit = parsed.provenance.unit
    let type = figmaTypeToDtcg(variable?.type)
    let finalValue = value
    if (type === 'number' && (unit === 'rem' || unit === 'px') && typeof value === 'number') {
      type = 'dimension'
      finalValue = { value: unit === 'rem' ? pxToRem(value) : value, unit }
    }
    if (type === 'string' || type === 'boolean') {
      warnings.push(`${label}: $type "${type}" is not a DTCG format type — re-declare it in a schema before constructing`)
    }
    const token: Record<string, unknown> = { $type: type, $value: finalValue }
    if (variable?.description) token.$description = variable.description
    ;(existing as Record<string, unknown>).$root = token
    // the group path gained its base token — aliases pointing at it re-target
    if (rootedPaths !== undefined) rootedPaths.add(segments.join('.'))
    return
  }
  const parsed = parseDescription(variable?.description)
  const unit = parsed.provenance.unit
  let type = figmaTypeToDtcg(variable?.type)
  let finalValue = value
  // the unit rode the toker: provenance description through figma (§5.2) —
  // restore dimension-ness; rem re-divides by PX_PER_REM (the one conversion site)
  if (type === 'number' && (unit === 'rem' || unit === 'px') && typeof value === 'number') {
    type = 'dimension'
    finalValue = { value: unit === 'rem' ? pxToRem(value) : value, unit }
  }
  // figma's STRING/BOOLEAN variables have no DTCG equivalent — the export is
  // knowingly not format-conformant there; the schema re-types on import
  if (type === 'string' || type === 'boolean') {
    warnings.push(`${label}: $type "${type}" is not a DTCG format type — re-declare it in a schema before constructing`)
  }
  const token: Record<string, unknown> = { $type: type, $value: finalValue }
  if (variable?.description) token.$description = variable.description
  current[last] = token
}

interface ExtractCtx {
  collections: FigmaCollection[]
  warnings: string[]
  stats: ExportStats
}

/** a figma alias is collection-qualified — the document's flat path is the variable name */
function flatPathOf(alias: string): string {
  const slash = alias.indexOf('/')
  return slash === -1 ? alias : alias.slice(slash + 1)
}

function tokenValue(raw: unknown, ctx: ExtractCtx, label: string): unknown {
  if (isAliasValue(raw)) {
    ctx.stats.aliases++
    const flat = flatPathOf(raw.$alias)
    const dotPath = flat.split('/').join('.')
    // the flat path may be ambiguous — several collections can hold a
    // variable of the same name; the document alias cannot disambiguate
    const holders = ctx.collections.filter(c => !c.name.startsWith('$') && c.variables.some(v => v.name === flat))
    if (holders.length > 1) {
      ctx.warnings.push(`${label}: flat path "${flat}" exists in ${holders.length} collections (${holders.map(h => h.name).join(', ')}) — the document alias cannot disambiguate; resolution order decides`)
    }
    return `{${dotPath}}`
  }
  if (isComposedValue(raw)) {
    ctx.stats.composed++
    const colorPart = raw.color
    const opacityPart = raw.opacity
    if (isAliasValue(colorPart)) {
      const dotPath = flatPathOf(colorPart.$alias).split('/').join('.')
      if (typeof opacityPart === 'number') {
        return { colorSpace: 'srgb', components: { $ref: `#/${flatPathOf(colorPart.$alias)}/$value/components` }, alpha: opacityPart / 100 }
      }
      if (isAliasValue(opacityPart)) {
        return { colorSpace: 'srgb', components: { $ref: `#/${flatPathOf(colorPart.$alias)}/$value/components` }, alpha: { $ref: `#/${flatPathOf(opacityPart.$alias)}/$value` } }
      }
      ctx.warnings.push(`${label}: unsupported composed opacity`)
      return `{${dotPath}}`
    }
    const native = isColorValue(colorPart) ? (colorPart as Color) : undefined
    if (isHexColor(colorPart)) {
      const base = hexToColor(colorPart)
      let resolved: number | null = null
      if (typeof opacityPart === 'number') resolved = opacityPart / 100
      else if (isAliasValue(opacityPart)) {
        resolved = resolveOpacityAlias(opacityPart.$alias, label, ctx)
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
        resolved = resolveOpacityAlias(opacityPart.$alias, label, ctx)
        if (resolved === null) ctx.warnings.push(`${label}: composed opacity unresolvable`)
      }
      const finalAlpha = resolved === null ? (native.alpha ?? 1) : resolved * (native.alpha ?? 1)
      return finalAlpha < 1 ? { ...native, alpha: finalAlpha } : { ...native, alpha: undefined }
    }
    ctx.warnings.push(`${label}: unsupported composed color — exported as-is`)
    return colorPart
  }
  ctx.stats.literals++
  if (isHexColor(raw)) return hexToColor(raw)
  if (typeof raw === 'object' && raw !== null && 'r' in raw) {
    const rgba = raw as { r: number; g: number; b: number; a?: number }
    const color: Color = { colorSpace: 'srgb', components: [rgba.r, rgba.g, rgba.b] }
    if (rgba.a !== undefined && rgba.a < 1) color.alpha = rgba.a
    return color
  }
  return raw
}

function resolveOpacityAlias(alias: string, label: string, ctx: ExtractCtx): number | null {
  const slash = alias.indexOf('/')
  if (slash <= 0) return null
  const collection = ctx.collections.find(c => c.name === alias.slice(0, slash))
  if (!collection) return null
  const varName = alias.slice(slash + 1)
  const target = collection.variables.find(v => v.name === varName)
  if (!target) return null
  if (Object.keys(target.values).length > 1) {
    ctx.warnings.push(`${label}: opacity alias "${alias}" has per-mode values — the first mode's value is baked in (figma's own constraint)`)
  }
  const value = Object.values(target.values)[0]
  return typeof value === 'number' ? value / 100 : null
}

import type { Color, Tree, TreeExtensions, TreeGroup, TreeToken } from '@token-schema/core'
import { EXT_KEY } from '@token-schema/core'
import { isAliasValue, isComposedValue, type FigmaAliasValue, type FigmaCollection, type FigmaOutput, type FigmaValue } from './figma-types'

/**
 * Figma → DTCG tree. Values map natively (aliases → `{dot.path}` strings,
 * composed colors → alpha overrides, literals → typed values); derivation
 * provenance round-trips through the `token-schema: ` description prefix.
 */

export interface ExportStats {
  aliases: number
  composed: number
  literals: number
}

export interface ExportResult {
  tree: Tree
  warnings: string[]
  stats: ExportStats
}

const PROVENANCE_PREFIX = 'token-schema: '

/** splits a `token-schema: {json}` description into provenance + human text */
export function parseDescription(description: string | undefined): { provenance: Record<string, unknown>; description?: string } {
  if (description === undefined || !description.startsWith(PROVENANCE_PREFIX)) {
    return { provenance: {}, description }
  }
  const rest = description.slice(PROVENANCE_PREFIX.length)
  const newline = rest.indexOf('\n')
  const jsonPart = newline === -1 ? rest : rest.slice(0, newline)
  const human = newline === -1 ? undefined : rest.slice(newline + 1).trim() || undefined
  try {
    const parsed = JSON.parse(jsonPart)
    return { provenance: typeof parsed === 'object' && parsed !== null ? parsed : {}, description: human }
  } catch {
    return { provenance: {}, description }
  }
}

/** serializes provenance + human text back into a figma description */
export function serializeDescription(provenance: Record<string, unknown>, description?: string): string {
  const json = JSON.stringify(provenance)
  return description !== undefined && description.length > 0 ? `${PROVENANCE_PREFIX}${json}\n${description}` : `${PROVENANCE_PREFIX}${json}`
}

function figmaPathToDot(figmaPath: string, warnings: string[], label: string): string {
  if (figmaPath.includes('.')) {
    warnings.push(`${label}: alias "${figmaPath}" contains "." — dot-paths cannot round-trip names with dots`)
  }
  return figmaPath.split('/').join('.')
}

function alphaByte(color: Color): number {
  return Math.round((color.alpha ?? 1) * 255)
}

/** bakes a 0–1 fraction into the color; opaque colors carry no alpha key */
function bakeAlpha(color: Color, alphaFraction: number): Color {
  const alpha = Math.min(1, Math.max(0, alphaFraction))
  return alpha < 1 ? { ...color, alpha } : { ...color, alpha: undefined }
}

interface Ctx {
  label: string
  collections: FigmaCollection[]
  warnings: string[]
  stats: ExportStats
}

function valueToToken(value: FigmaValue, ctx: Ctx): TreeToken['$value'] | { ref: string; alpha?: number | string } {
  if (isAliasValue(value)) {
    ctx.stats.aliases++
    return { ref: figmaPathToDot(value.$alias, ctx.warnings, ctx.label) }
  }
  if (isComposedValue(value)) {
    ctx.stats.composed++
    // composed: an aliased (or literal) color with an opacity override —
    // figma's opacity is a percentage (0–100); the tree's alpha is a 0–1 fraction
    const colorPart = value.color
    const opacityPart = value.opacity
    if (isAliasValue(colorPart)) {
      const ref = figmaPathToDot(colorPart.$alias, ctx.warnings, ctx.label)
      if (typeof opacityPart === 'number') {
        return { ref, alpha: opacityPart / 100 }
      }
      if (isAliasValue(opacityPart)) {
        // preserve the reference — figma resolves the aliased numeric variable
        // per mode; the tree's alpha reference is a braced {alias} string
        return { ref, alpha: `{${figmaPathToDot(opacityPart.$alias, ctx.warnings, ctx.label)}}` }
      }
      ctx.warnings.push(`${ctx.label}: unsupported composed opacity — exported without alpha`)
      return { ref }
    }
    if (isColorLiteral(colorPart) || (typeof colorPart === 'string' && HEX_RE.test(colorPart))) {
      // figma's own constraint: a literal color can only pair with an aliased
      // opacity — the reference is resolved and baked into the alpha
      let resolved: number | null = null
      if (typeof opacityPart === 'number') {
        resolved = opacityPart / 100
      } else if (isAliasValue(opacityPart)) {
        resolved = resolveOpacityAlias((opacityPart as FigmaAliasValue).$alias, ctx)
        if (resolved === null) {
          ctx.warnings.push(`${ctx.label}: composed opacity references an unresolvable or non-numeric variable — exported without alpha`)
        }
      }
      const base = isColorLiteral(colorPart) ? colorPart : hexToColor(colorPart as string)
      const baseAlpha = base.alpha ?? 1
      const finalAlpha = resolved === null ? baseAlpha : resolved * baseAlpha
      return bakeAlpha(base, finalAlpha)
    }
    ctx.warnings.push(`${ctx.label}: unsupported composed color — exported as-is`)
    return value as unknown as TreeToken['$value']
  }
  ctx.stats.literals++
  return valueToLiteral(value, ctx)
}

function resolveOpacityAlias(alias: string, ctx: Ctx): number | null {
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

const HEX_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

function hexToColor(hex: string): Color {
  let h = hex.slice(1).toLowerCase()
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
  const color: Color = { colorSpace: 'srgb', components: [byte(0), byte(2), byte(4)], hex: `#${h.slice(0, 6)}` }
  if (h.length === 8) {
    const alpha = parseInt(h.slice(6, 8), 16) / 255
    if (alpha < 1) color.alpha = alpha
  }
  return color
}

function isColorLiteral(v: unknown): v is Color {
  return typeof v === 'object' && v !== null && 'colorSpace' in v
}

function valueToLiteral(value: FigmaValue, ctx: Ctx): TreeToken['$value'] {
  if (isColorLiteral(value)) return value
  if (typeof value === 'string' && HEX_RE.test(value)) return hexToColor(value)
  return value as TreeToken['$value']
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function exportTokenTree(figma: FigmaOutput): ExportResult {
  const warnings: string[] = []
  const stats: ExportStats = { aliases: 0, composed: 0, literals: 0 }
  const tree: Tree = {}

  for (const collection of figma.collections) {
    const collectionKey = collection.name
    if (/[{}.$]/.test(collectionKey)) {
      warnings.push(`${collectionKey}: collection names containing { } . $ cannot round-trip — the DTCG name restrictions apply`)
    }
    const node: TreeGroup = {}
    const ext: TreeExtensions = { modes: [...collection.modes] }
    const parsedCollection = parseDescription(collection.description)
    const collectionProvenance = parsedCollection.provenance
    // description metadata (modes/dimensions) merges over the live modes
    for (const [k, v] of Object.entries(collectionProvenance)) {
      ;(ext as Record<string, unknown>)[k] = v
    }
    node.$extensions = { [EXT_KEY]: ext }
    if (parsedCollection.description !== undefined) node.$description = parsedCollection.description

    for (const variable of collection.variables) {
      const label = `${collectionKey}/${variable.name}`
      const ctx: Ctx = { label, collections: figma.collections, warnings, stats }
      if (/[{}.$]/.test(variable.name)) {
        warnings.push(`${label}: variable names containing { } . $ cannot round-trip — the DTCG name restrictions apply`)
      }
      const parsedVariable = parseDescription(variable.description)
      const provenance = parsedVariable.provenance

      // per-mode values; identical values collapse to a plain token
      const perMode: Record<string, TreeToken['$value'] | { ref: string; alpha?: number | string }> = {}
      for (const mode of collection.modes) {
        const raw = variable.values[mode]
        if (raw === undefined) continue
        perMode[mode] = valueToToken(raw, { ...ctx, label: `${label} (${mode})` })
      }
      const modeEntries = Object.entries(perMode)
      if (modeEntries.length === 0) {
        warnings.push(`${label}: has no values in any mode, skipped`)
        continue
      }

      const insert = (segments: string[], token: TreeToken): void => { // segments = variable name segments
        let current: Record<string, unknown> = node as Record<string, unknown>
        for (let i = 0; i < segments.length - 1; i++) {
          const key = segments[i]
          if (!isGroup(current[key])) {
            if (current[key] !== undefined) {
              warnings.push(`${label}: "${segments.slice(0, i + 1).join('/')}" is both a value and a group — the value is replaced by the group`)
            }
            current[key] = {}
          }
          current = current[key] as Record<string, unknown>
        }
        const last = segments[segments.length - 1]
        if (current[last] !== undefined) {
          warnings.push(`${label}: duplicate token "${segments.join('/')}" — the last one wins`)
        }
        current[last] = token
      }

      const buildToken = (value: TreeToken['$value'], alpha?: number | string): TreeToken => {
        const token: TreeToken = { $type: variable.type === 'COLOR' ? 'color' : figmaTypeToTree(variable.type), $value: value }
        if (parsedVariable.description !== undefined) token.$description = parsedVariable.description
        const merged: Record<string, unknown> = { ...provenance }
        if (alpha !== undefined) merged.alpha = alpha
        if (Object.keys(merged).length > 0) token.$extensions = { [EXT_KEY]: merged }
        return token
      }

      const isRefShape = (v: unknown): v is { ref: string; alpha?: number | string } =>
        typeof v === 'object' && v !== null && 'ref' in v

      const collapsed = modeEntries.length === 1 || modeEntries.every(([, v]) => deepEqual(v, modeEntries[0][1]))
      if (collapsed) {
        const first = modeEntries[0][1]
        if (isRefShape(first)) {
          insert([...variable.name.split('/')], buildToken(`{${first.ref}}`, first.alpha))
        } else {
          insert([...variable.name.split('/')], buildToken(first))
        }
      } else {
        const group: Record<string, unknown> = { $extensions: { [EXT_KEY]: { modeMap: true } } }
        for (const [mode, value] of modeEntries) {
          if (isRefShape(value)) {
            group[mode] = buildToken(`{${value.ref}}`, value.alpha)
          } else {
            group[mode] = buildToken(value)
          }
        }
        insert([...variable.name.split('/')], group as unknown as TreeToken)
      }
    }

    tree[collectionKey] = node
  }

  return { tree, warnings, stats }
}

function isGroup(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !('$value' in v)
}

function figmaTypeToTree(type: string): string {
  switch (type) {
    case 'FLOAT': return 'number'
    case 'BOOLEAN': return 'boolean'
    default: return 'string'
  }
}

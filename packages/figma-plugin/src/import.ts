import { EXT_KEY, extOf, isColorValue, isHex, type Color, type ResolverDocument, type TreeValue } from '@token-schema/core'
import type { FigmaVarType } from './figma-types'

/**
 * DTCG resolver document → figma variables.
 *
 * Each set → a figma collection with Default mode.
 * Each modifier → a figma collection with the context values as modes.
 * Token values → variable values (aliases resolved through figma's system).
 */

export interface ImportPlan {
  collections: { name: string; modes: string[]; variables: ImportedVariable[] }[]
  warnings: string[]
}

export interface ImportedVariable {
  name: string
  type: FigmaVarType
  /** per-mode values, keyed by mode name (for modifiers) or 'Default' (for sets) */
  values: Record<string, ImportValue>
  description?: string
}

export type ImportValue =
  | { kind: 'alias'; path: string; alpha?: number | string }
  | { kind: 'literal'; value: number | string | boolean | Color }

/** walks a resolver document and produces an import plan */
export function planImport(doc: ResolverDocument): ImportPlan {
  const warnings: string[] = []
  const collections: ImportPlan['collections'] = []

  for (const [setName, set] of Object.entries(doc.sets ?? {})) {
    const variables: ImportedVariable[] = []
    for (const source of set.sources) {
      walkSource(source, [], setName, 'Default', variables, warnings)
    }
    collections.push({ name: setName, modes: ['Default'], variables })
  }

  for (const [modName, modifier] of Object.entries(doc.modifiers ?? {})) {
    const modeNames = Object.keys(modifier.contexts)
    if (modeNames.length === 0) {
      warnings.push(`${modName}: modifier has no contexts — skipped`)
      continue
    }
    const variables: ImportedVariable[] = []
    const byName = new Map<string, ImportedVariable>()
    for (const [contextKey, sources] of Object.entries(modifier.contexts)) {
      for (const source of sources) {
        const contextVars: ImportedVariable[] = []
        walkSource(source, [], modName, contextKey, contextVars, warnings)
        for (const v of contextVars) {
          const existing = byName.get(v.name)
          if (existing === undefined) {
            byName.set(v.name, v)
          } else {
            existing.values[contextKey] = v.values[contextKey]
          }
        }
      }
    }
    variables.push(...byName.values())
    collections.push({ name: modName, modes: modeNames, variables })
  }

  return { collections, warnings }
}

function walkSource(
  source: Record<string, unknown>,
  prefix: string[],
  collectionName: string,
  modeName: string,
  out: ImportedVariable[],
  warnings: string[]
): void {
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith('$')) continue
    const name = [...prefix, key].join('/')
    const label = `${collectionName}/${name}`
    if (isTokenNode(value)) {
      out.push(tokenToVariable(key, value as Record<string, unknown>, prefix, modeName, warnings, label))
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      walkSource(value as Record<string, unknown>, [...prefix, key], collectionName, modeName, out, warnings)
    }
  }
}

function isTokenNode(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && '$value' in v
}

function tokenToVariable(
  key: string,
  token: Record<string, unknown>,
  prefix: string[],
  modeName: string,
  warnings: string[],
  label: string
): ImportedVariable {
  const name = [...prefix, key].join('/')
  const type = treeTypeToFigma(String(token.$type ?? 'string'))
  const value = toImportValue(token.$value, extOf(token), warnings, label)
  const description = typeof token.$description === 'string' ? token.$description : undefined
  return { name, type, values: { [modeName]: value }, ...(description !== undefined ? { description } : {}) }
}

interface ImportAlias { kind: 'alias'; path: string; alpha?: number | string }
interface ImportLiteral { kind: 'literal'; value: number | string | boolean | Color }

function toImportValue(value: unknown, ext: ReturnType<typeof extOf>, warnings: string[], label: string): ImportValue {
  if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
    const alias: ImportAlias = { kind: 'alias', path: value.slice(1, -1).split('.').join('/') }
    if (ext?.alpha !== undefined) alias.alpha = ext.alpha
    return alias
  }
  if (isColorValue(value)) return { kind: 'literal', value }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    return { kind: 'literal', value: (value as unknown as { value: number }).value }
  }
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return { kind: 'literal', value }
  }
  if (Array.isArray(value)) return { kind: 'literal', value: value.join(', ') }
  warnings.push(`${label}: unsupported value`)
  return { kind: 'literal', value: '' }
}

function treeTypeToFigma(type: string): FigmaVarType {
  switch (type) {
    case 'color': return 'COLOR'
    case 'dimension': case 'number': case 'fontWeight': return 'FLOAT'
    case 'boolean': return 'BOOLEAN'
    default: return 'STRING'
  }
}

// re-export for code.ts
export { serializeDescription, parseDescription } from './export'

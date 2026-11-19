import type { TokenTree } from '@token-schema/core'
import type { FigmaAliasValue, FigmaCollection, FigmaOutput, FigmaValue, FigmaVariable, FigmaVarType } from './figma-types'
import { exportTokenTree, type ExportStats } from './export'

figma.showUI(__html__, { width: 400, height: 560 })

interface ExportMessage {
  type: 'export'
}

type PluginMessage = ExportMessage

figma.ui.onmessage = async (msg: PluginMessage) => {
  try {
    if (msg?.type === 'export') {
      const result = await exportSchema()
      figma.ui.postMessage({ type: 'export-result', ...result })
    }
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: String(e) })
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function rgbToHex(rgb: RGB | RGBA): string {
  const channel = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0')
  const hex = `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`
  const alpha = (rgb as RGBA).a
  return alpha !== undefined && alpha < 1 ? `${hex}${channel(alpha)}` : hex
}

function isAlias(v: unknown): v is { type: 'VARIABLE_ALIAS'; id: string } {
  return v !== null && typeof v === 'object' && (v as { type?: unknown }).type === 'VARIABLE_ALIAS'
}

function isComposed(v: unknown): v is { color: unknown; opacity: unknown } {
  return v !== null && typeof v === 'object' && 'color' in v && 'opacity' in v
}

async function exportSchema(): Promise<{ tree: TokenTree; warnings: string[]; stats: ExportStats; extracted: FigmaOutput }> {
  const extractionWarnings: string[] = []
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const output: FigmaOutput = { collections: [] }

  for (const collection of collections) {
    const variables: FigmaVariable[] = []
    for (const id of [...collection.variableIds]) {
      try {
        const v = await figma.variables.getVariableByIdAsync(id)
        if (!v) {
          extractionWarnings.push(`${collection.name}: variable ${id} not found, skipped`)
          continue
        }
        const values: Record<string, FigmaValue> = {}
        let fallback: unknown
        for (const mode of collection.modes) {
          const raw = v.valuesByMode[mode.modeId]
          if (fallback === undefined && raw !== undefined) fallback = raw
        }
        for (const mode of collection.modes) {
          const raw = v.valuesByMode[mode.modeId] ?? fallback
          values[capitalize(mode.name)] = await toValue(raw)
        }
        variables.push({ name: v.name, type: v.resolvedType as FigmaVarType, values })
      } catch (e) {
        extractionWarnings.push(`${collection.name}/${String(e)}`)
      }
    }
    const jsonCollection: FigmaCollection = {
      name: collection.name,
      modes: collection.modes.map(m => capitalize(m.name)),
      hiddenFromPublishing: collection.hiddenFromPublishing,
      variables
    }
    output.collections.push(jsonCollection)
  }

  const { tree, warnings, stats } = exportTokenTree(output)
  return { tree, warnings: [...extractionWarnings, ...warnings], stats, extracted: output }
}

async function toValue(raw: unknown): Promise<FigmaValue> {
  if (raw === undefined) throw new Error('no value set in any mode')
  if (isAlias(raw)) {
    const target = await figma.variables.getVariableByIdAsync(raw.id)
    if (!target) throw new Error('alias target not found')
    const collection = await figma.variables.getVariableCollectionByIdAsync(target.variableCollectionId)
    if (!collection) throw new Error('alias collection not found')
    return { $alias: `${capitalize(collection.name)}/${target.name}` }
  }
  if (isComposed(raw)) {
    return {
      color: await toValue((raw as { color: unknown }).color) as string | FigmaAliasValue,
      opacity: await toValue((raw as { opacity: unknown }).opacity) as number | FigmaAliasValue
    }
  }
  if (typeof raw === 'object' && raw !== null && 'r' in raw) {
    return rgbToHex(raw as RGB | RGBA)
  }
  if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw
  throw new Error(`unsupported value type: ${JSON.stringify(raw)}`)
}

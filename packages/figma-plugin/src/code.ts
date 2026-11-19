import type { TokenTree, TokenValue } from '@token-schema/core'
import type { FigmaAliasValue, FigmaCollection, FigmaOutput, FigmaValue, FigmaVariable, FigmaVarType } from './figma-types'
import { exportTokenTree, type ExportStats } from './export'
import { planImport } from './import'

figma.showUI(__html__, { width: 420, height: 680 })

interface ExportMessage {
  type: 'export'
}

interface ImportMessage {
  type: 'import'
  tree: TokenTree
}

type PluginMessage = ExportMessage | ImportMessage

figma.ui.onmessage = async (msg: PluginMessage) => {
  try {
    if (msg?.type === 'export') {
      const result = await exportSchema()
      figma.ui.postMessage({ type: 'export-result', ...result })
    }
    if (msg?.type === 'import') {
      const count = await importTree(msg.tree)
      figma.ui.postMessage({ type: 'done', count })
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

function hexToRgb(hex: string): RGB | RGBA {
  let h = hex.replace('#', '').toLowerCase()
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  let a: number | undefined
  if (h.length === 8) {
    a = parseInt(h.slice(6, 8), 16) / 255
    h = h.slice(0, 6)
  }
  const n = parseInt(h, 16)
  const rgb: RGB = {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255
  }
  return a !== undefined && a < 1 ? { ...rgb, a } : rgb
}

function isPathValue(value: TokenValue): value is { $path: string; alpha?: number } {
  return typeof value === 'object' && value !== null && '$path' in value
}

/** tree address "a.b.c" → varMap key "a/b-c" (collection key / variable name) */
function refMapKey(path: string): string {
  const dot = path.indexOf('.')
  if (dot <= 0) return path
  return `${path.slice(0, dot)}/${path.slice(dot + 1).split('.').join('/')}`
}

async function importTree(tree: TokenTree): Promise<number> {
  const plan = planImport(tree)
  const varMap = new Map<string, Variable>()
  const pending: { variable: Variable; values: Record<string, TokenValue>; modeIds: Map<string, string> }[] = []

  for (const c of plan.collections) {
    const local = await figma.variables.getLocalVariableCollectionsAsync()
    let collection = local.find(l => l.name === c.name)
    const created = !collection
    if (!collection) collection = figma.variables.createVariableCollection(c.name)

    if (created) {
      collection.renameMode(collection.modes[0].modeId, c.modes[0])
      for (let i = 1; i < c.modes.length; i++) collection.addMode(c.modes[i])
    } else {
      const existing = new Set(collection.modes.map(m => m.name))
      for (const modeName of c.modes) {
        if (!existing.has(modeName)) collection.addMode(modeName)
      }
    }

    const modeIds: Map<string, string> = new Map(
      collection.modes.map((m): [string, string] => [m.name, m.modeId])
    )

    const plannedNames = new Set(c.variables.map(v => v.name))
    for (const id of [...collection.variableIds]) {
      const v = await figma.variables.getVariableByIdAsync(id)
      if (v && v.variableCollectionId === collection.id && !plannedNames.has(v.name)) v.remove()
    }

    for (const planned of c.variables) {
      let variable: Variable | null = null
      for (const id of [...collection.variableIds]) {
        const candidate = await figma.variables.getVariableByIdAsync(id)
        if (candidate && candidate.name === planned.name) {
          variable = candidate
          break
        }
      }
      if (!variable) variable = figma.variables.createVariable(planned.name, collection, planned.type)
      varMap.set(`${c.name}/${planned.name}`, variable)
      pending.push({ variable, values: planned.values, modeIds })
    }
  }

  for (const { variable, values, modeIds } of pending) {
    for (const [modeName, value] of Object.entries(values)) {
      const modeId = modeIds.get(modeName)
      if (!modeId) continue
      if (isPathValue(value)) {
        const target = varMap.get(refMapKey(value.$path))
        if (!target) continue
        if (
          typeof value.alpha === 'number' &&
          variable.resolvedType === 'COLOR' &&
          value.alpha >= 0 &&
          value.alpha <= 1
        ) {
          try {
            variable.setValueForMode(modeId, {
              color: { type: 'VARIABLE_ALIAS', id: target.id },
              opacity: value.alpha * 100
            })
            continue
          } catch (e) {
            void e
            // older figma runtimes reject composed writes — degrade to a
            // plain alias; the alpha stays available via the -alpha variable
          }
        }
        variable.setValueForMode(modeId, { type: 'VARIABLE_ALIAS', id: target.id })
      } else if (variable.resolvedType === 'COLOR' && typeof value === 'string' && value.startsWith('#')) {
        variable.setValueForMode(modeId, hexToRgb(value))
      } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        variable.setValueForMode(modeId, value)
      }
    }
  }

  return varMap.size
}

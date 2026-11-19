import { materializeTree, reverseMapFigma } from '@token-schema/core'
import type { FigmaOutput, FigmaValue, FigmaVariable, FigmaCollection, FigmaVarType } from '@token-schema/core'

figma.showUI(__html__, { width: 400, height: 560 })

interface ImportMessage {
  type: 'import'
  output: FigmaOutput
}

interface ExportMessage {
  type: 'export'
}

type PluginMessage = ImportMessage | ExportMessage

figma.ui.onmessage = async (msg: PluginMessage) => {
  try {
    if (msg?.type === 'import') {
      const count = await importTokens(msg.output)
      figma.ui.postMessage({ type: 'done', count })
    }
    if (msg?.type === 'export') {
      const result = await exportSchema()
      figma.ui.postMessage({ type: 'export-result', ...result })
    }
  } catch (e) {
    figma.ui.postMessage({ type: 'error', message: String(e) })
  }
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

function rgbToHex(rgb: RGB | RGBA): string {
  const channel = (n: number) => Math.round(n * 255).toString(16).padStart(2, '0')
  const hex = `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`
  const alpha = (rgb as RGBA).a
  return alpha !== undefined && alpha < 1 ? `${hex}${channel(alpha)}` : hex
}

interface PendingVariable {
  variable: Variable
  modeIds: Map<string, string>
  values: Record<string, FigmaValue>
}

async function importTokens(output: FigmaOutput): Promise<number> {
  const varMap = new Map<string, Variable>()
  const pending: PendingVariable[] = []

  for (const jsonCollection of output.collections) {
    const local = await figma.variables.getLocalVariableCollectionsAsync()
    let collection = local.find(c => c.name === jsonCollection.name)
    const created = !collection
    if (!collection) collection = figma.variables.createVariableCollection(jsonCollection.name)

    collection.hiddenFromPublishing = jsonCollection.hiddenFromPublishing

    if (created) {
      collection.renameMode(collection.modes[0].modeId, jsonCollection.modes[0])
      for (let i = 1; i < jsonCollection.modes.length; i++) {
        collection.addMode(jsonCollection.modes[i])
      }
    } else {
      const existingModes = new Set(collection.modes.map(m => m.name))
      for (const modeName of jsonCollection.modes) {
        if (!existingModes.has(modeName)) collection.addMode(modeName)
      }
    }

    const modeIds: Map<string, string> = new Map(
      collection.modes.map((m): [string, string] => [m.name, m.modeId])
    )

    const jsonNames = new Set(jsonCollection.variables.map(v => v.name))
    if (!created) {
      for (const id of [...collection.variableIds]) {
        const existing = await figma.variables.getVariableByIdAsync(id)
        if (existing && existing.variableCollectionId === collection.id && !jsonNames.has(existing.name)) {
          existing.remove()
        }
      }
    }

    for (const jsonVar of jsonCollection.variables) {
      let variable: Variable | null = null
      for (const id of [...collection.variableIds]) {
        const candidate = await figma.variables.getVariableByIdAsync(id)
        if (candidate && candidate.name === jsonVar.name) {
          variable = candidate
          break
        }
      }
      if (!variable) {
        variable = figma.variables.createVariable(jsonVar.name, collection, jsonVar.type)
      }
      varMap.set(`${jsonCollection.name}/${jsonVar.name}`, variable)
      pending.push({ variable, modeIds, values: jsonVar.values })
    }
  }

  for (const { variable, modeIds, values } of pending) {
    for (const [modeName, value] of Object.entries(values)) {
      const modeId = modeIds.get(modeName)
      if (!modeId) continue
      if (value !== null && typeof value === 'object' && '$path' in (value as Record<string, unknown>)) {
        const ref = value as { $path: string; alpha?: number }
        const target = resolveRefPath(ref.$path, varMap)
        if (!target) throw new Error(`unresolved reference "${ref.$path}"`)
        if (
          typeof ref.alpha === 'number' &&
          variable.resolvedType === 'COLOR' &&
          ref.alpha >= 0 &&
          ref.alpha <= 1
        ) {
          try {
            variable.setValueForMode(modeId, {
              color: { type: 'VARIABLE_ALIAS', id: target.id },
              opacity: ref.alpha * 100
            })
            continue
          } catch (e) {
            void e
            // older figma runtimes reject composed writes — degrade to a plain
            // alias; the alpha stays available via the -alpha variable
          }
        }
        variable.setValueForMode(modeId, { type: 'VARIABLE_ALIAS', id: target.id })
      } else if (variable.resolvedType === 'COLOR') {
        variable.setValueForMode(modeId, hexToRgb(String(value)))
      } else {
        variable.setValueForMode(modeId, value as number | string)
      }
    }
  }

  return varMap.size
}

function resolveRefPath(path: string, varMap: Map<string, Variable>): Variable | undefined {
  const segments = path.split('.')
  const collectionName = capitalize(segments[0])
  const rest = segments.slice(1)
  if (rest.length === 0) return undefined
  const candidates = [rest.join('/'), `${rest.slice(0, -1).join('/')}-${rest[rest.length - 1]}`]
  for (const name of candidates) {
    const v = varMap.get(`${collectionName}/${name}`)
    if (v) return v
  }
  return undefined
}

function isAlias(v: unknown): v is { type: 'VARIABLE_ALIAS'; id: string } {
  return v !== null && typeof v === 'object' && (v as { type?: unknown }).type === 'VARIABLE_ALIAS'
}

async function exportSchema(): Promise<{ schema: unknown; warnings: string[]; zodIssues: string[]; extracted: FigmaOutput }> {
  const warnings: string[] = []
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const output: FigmaOutput = { collections: [] }

  for (const collection of collections) {
    const variables: FigmaVariable[] = []
    for (const id of [...collection.variableIds]) {
      try {
        const v = await figma.variables.getVariableByIdAsync(id)
        if (!v) {
          warnings.push(`${collection.name}: variable ${id} not found, skipped`)
          continue
        }
        const values: Record<string, FigmaValue> = {}
        for (const mode of collection.modes) {
          const raw = v.valuesByMode[mode.modeId]
          values[capitalize(mode.name)] = await toValue(raw)
        }
        variables.push({ name: v.name, type: v.resolvedType as unknown as FigmaVarType, values })
      } catch (e) {
        warnings.push(`${collection.name}/${String(e)}`)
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

  try {
    const result = reverseMapFigma(output)
    try {
      materializeTree(result.schema, undefined)
    } catch (e) {
      const matIssues = (e as { issues?: string[] }).issues ?? [String(e)]
      result.zodIssues = [...result.zodIssues, ...matIssues]
    }
    return { ...result, extracted: output }
  } catch (e) {
    return { schema: {}, warnings: [...warnings, `reverse mapping failed: ${String(e)}`], zodIssues: [], extracted: output }
  }
}

async function toValue(raw: unknown): Promise<FigmaValue> {
  try {
    if (isAlias(raw)) {
      const target = await figma.variables.getVariableByIdAsync(raw.id)
      if (!target) throw new Error('alias target not found')
      const collection = await figma.variables.getVariableCollectionByIdAsync(target.variableCollectionId)
      if (!collection) throw new Error('alias collection not found')
      return { $alias: `${capitalize(collection.name)}/${target.name}` } as unknown as FigmaValue
    }
    if (typeof raw === 'object' && raw !== null && 'r' in raw) {
      return rgbToHex(raw as RGB | RGBA)
    }
    if (typeof raw === 'object' && raw !== null && 'color' in raw && 'opacity' in raw) {
      const composed = raw as { color: unknown; opacity: unknown }
      return {
        color: await toValue(composed.color),
        opacity: await toValue(composed.opacity)
      }
    }
    if (typeof raw === 'number') return raw
    if (typeof raw === 'string') return raw
    throw new Error(`unsupported value type: ${JSON.stringify(raw)}`)
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e))
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

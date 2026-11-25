import type { Color } from '@toker/core'
import { isColorValue, outputTargets, SCALE_ROLES, schemaTargets, validateResolverDocument, type ConstructData } from '@toker/core'
import { isAliasValue, isComposedValue, type FigmaAliasValue, type FigmaCollection, type FigmaOutput, type FigmaValue, type FigmaVariable, type FigmaVarType } from './figma-types'
import { exportResolverDoc, type ExportStats } from './export'
import { planImport, type ImportValue } from './import'
import type { ResolverDocument } from '@toker/core'

/** bumps with every change — shows up in every figma notification so a stale
 * plugin session is immediately obvious */
const BUILD = 'build-19'

console.log('[toker]', BUILD, 'plugin code loaded')
figma.showUI(__html__, { width: 420, height: 800 })

interface ExportMessage {
  type: 'export'
  target: string
}

interface ImportMessage {
  type: 'import'
  tree: ResolverDocument
}

interface GenerateMessage {
  type: 'generate'
  target: string
  schemes: ConstructData['schemes']
  roles: ConstructData['roles']
}

interface SaveScalesMessage {
  type: 'save-scales'
  scales: Record<string, string>
}

interface ScanScalesMessage {
  type: 'scan-scales'
}

type PluginMessage = ExportMessage | ImportMessage | GenerateMessage | SaveScalesMessage | ScanScalesMessage

figma.ui.postMessage({
  type: 'targets',
  build: BUILD,
  targets: schemaTargets.map(t => ({
    name: t.name,
    required: t.required,
    optional: t.optional,
    paletteVariants: t.paletteVariants
  })),
  outputs: outputTargets.map(t => ({ name: t.name, label: t.label, filename: t.filename }))
})

interface NotifyMessage {
  type: 'notify'
  message: string
}

figma.ui.onmessage = async (msg: PluginMessage | NotifyMessage) => {
  try {
    if ((msg as NotifyMessage)?.type === 'notify') {
      figma.notify((msg as NotifyMessage).message)
      return
    }
    if (msg?.type === 'export') {
      const outputTarget = outputTargets.find(t => t.name === msg.target)
      if (!outputTarget) {
        figma.ui.postMessage({ type: 'error', message: `unknown export target "${msg.target}"` })
        return
      }
      const extracted = await exportSchema()
      const scales = loadScales()
      const { document: resolverDoc, warnings: exportWarnings, stats } = exportResolverDoc(extracted.figmaOutput, scales !== undefined ? { scales } : undefined)
      const rendered = outputTarget.render(resolverDoc)
      figma.ui.postMessage({
        type: 'export-result',
        target: outputTarget.name,
        files: rendered.files,
        warnings: [...extracted.warnings, ...exportWarnings, ...rendered.warnings],
        stats
      })
    } else if (msg?.type === 'import') {
      // the import gate — an invalid document must never reach the wipe
      const issues = validateResolverDocument(msg.tree)
      if (issues.length > 0) {
        figma.notify(`toker ${BUILD}: import rejected — not a valid resolver document`)
        figma.ui.postMessage({ type: 'error', message: ['not a valid resolver document:', ...issues].join('\n') })
        return
      }
      const { count, failures } = await importTree(msg.tree)
      figma.notify(`toker ${BUILD}: imported ${count} variables${failures.length ? ' — ' + failures.length + ' ISSUES' : ''}`)
      figma.ui.postMessage({ type: 'done', count, warnings: failures })
    } else if (msg?.type === 'save-scales') {
      // the export tool's own mapping — authored in the UI, persisted for
      // the export alone
      try {
        figma.root.setSharedPluginData(PROFILE_NAMESPACE, SCALES_KEY, JSON.stringify(msg.scales ?? {}))
      } catch (e) {
        figma.notify(`toker ${BUILD}: scales persistence failed — ${String(e).slice(0, 80)}`)
      }
    } else if (msg?.type === 'scan-scales') {
      const groups = await scanScaleGroups()
      figma.ui.postMessage({
        type: 'scales-state',
        groups,
        scales: loadScales() ?? {},
        roles: SCALE_ROLES
      })
    } else if (msg?.type === 'generate') {
      const target = schemaTargets.find(t => t.name === msg.target)
      if (!target) {
        figma.ui.postMessage({ type: 'error', message: `unknown target "${msg.target}"` })
        return
      }
      const { document: resolvedDoc, issues } = target.construct({ schemes: msg.schemes as Record<string, string[]>, roles: msg.roles as Record<string, string> })
      // never import a broken document — issues mean refs would not resolve
      if (issues.length > 0) {
        figma.notify(`toker ${BUILD}: generation failed — ${issues.length} issues`)
        figma.ui.postMessage({ type: 'error', message: issues.join('\n') })
        return
      }
      if (Object.keys(resolvedDoc).length === 0) {
        figma.ui.postMessage({ type: 'error', message: 'generation produced an empty document' })
        return
      }
      // same gate as import — never import a structurally invalid document
      const structuralIssues = validateResolverDocument(resolvedDoc)
      if (structuralIssues.length > 0) {
        figma.notify(`toker ${BUILD}: generation failed — invalid document`)
        figma.ui.postMessage({ type: 'error', message: structuralIssues.join('\n') })
        return
      }
      const { count, failures } = await importTree(resolvedDoc as unknown as ResolverDocument)
      figma.notify(`toker ${BUILD}: imported ${count} variables${failures.length ? ' — ' + failures.length + ' ISSUES' : ''}`)
      figma.ui.postMessage({ type: 'done', count, warnings: failures })
    }
  } catch (e) {
    const message = String(e)
    figma.notify(`toker ${BUILD}: ERROR — ${message.slice(0, 120)}`)
    figma.ui.postMessage({ type: 'error', message })
  }
}


async function exportSchema(): Promise<{ figmaOutput: FigmaOutput; warnings: string[] }> {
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
          values[mode.name] = await toValue(raw)
        }
        variables.push({ name: v.name, type: v.resolvedType as FigmaVarType, values })
      } catch (e) {
        extractionWarnings.push(`${collection.name}/${String(e)}`)
      }
    }
    const jsonCollection: FigmaCollection = {
      name: collection.name,
      modes: collection.modes.map(m => m.name),
      hiddenFromPublishing: collection.hiddenFromPublishing,
      variables
    }
    output.collections.push(jsonCollection)
  }

  return { figmaOutput: output, warnings: extractionWarnings }
}

/** figma's own alias value — a different shape from the token-tree $alias */
function isVariableAlias(v: unknown): v is { type: 'VARIABLE_ALIAS'; id: string } {
  return v !== null && typeof v === 'object' && (v as { type?: unknown }).type === 'VARIABLE_ALIAS'
}

async function toValue(raw: unknown): Promise<FigmaValue> {
  if (raw === undefined) throw new Error('no value set in any mode')
  if (isVariableAlias(raw)) {
    const target = await figma.variables.getVariableByIdAsync(raw.id)
    if (!target) throw new Error('alias target not found')
    const collection = await figma.variables.getVariableCollectionByIdAsync(target.variableCollectionId)
    if (!collection) throw new Error('alias collection not found')
    return { $alias: `${collection.name}/${target.name}` }
  }
  if (isComposedValue(raw)) {
    return {
      color: await toValue((raw as { color: unknown }).color) as string | FigmaAliasValue,
      opacity: await toValue((raw as { opacity: unknown }).opacity) as number | FigmaAliasValue
    }
  }
  if (typeof raw === 'object' && raw !== null && 'r' in raw) {
    // figma hands us 0–1 floats — no hex round-trip, no precision loss
    const rgba = raw as RGB | RGBA
    const color: Color = { colorSpace: 'srgb', components: [rgba.r, rgba.g, rgba.b] }
    const a = (rgba as RGBA).a
    if (a !== undefined && a < 1) color.alpha = a
    return color
  }
  if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') return raw
  throw new Error(`unsupported value type: ${JSON.stringify(raw)}`)
}

/** the shared-plugin-data channel the EXPORT's scales mapping rides —
 *  authored in the plugin UI, persisted for the export tool alone; the
 *  import stores nothing the export reads (independent tools, §5.2) */
const PROFILE_NAMESPACE = 'dev.toker'
const SCALES_KEY = 'scales'

/** the export's persisted scales mapping, if the UI authored one */
function loadScales(): Record<string, string> | undefined {
  try {
    const raw = figma.root.getSharedPluginData(PROFILE_NAMESPACE, SCALES_KEY)
    if (raw === '') return undefined
    const parsed = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return undefined
    const scales: Record<string, string> = {}
    for (const [key, role] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof role === 'string') scales[key] = role
    }
    return scales
  } catch {
    return undefined
  }
}

/** scans the file's variables into scale-group candidates for the UI —
 *  every proper prefix of a variable name is a candidate group */
async function scanScaleGroups(): Promise<{ collection: string; path: string }[]> {
  const collections = await figma.variables.getLocalVariableCollectionsAsync()
  const namesById = new Map<string, string>()
  for (const collection of collections) namesById.set(collection.id, collection.name)
  const variables = await figma.variables.getLocalVariablesAsync()
  const groups = new Set<string>()
  for (const variable of variables) {
    const collection = namesById.get(variable.variableCollectionId)
    if (collection === undefined || collection.startsWith('$')) continue
    const segments = variable.name.split('/')
    for (let i = 1; i < segments.length; i++) {
      groups.add(`${collection}\u0000${segments.slice(0, i).join('/')}`)
    }
  }
  return [...groups]
    .map(entry => {
      const sep = entry.indexOf('\u0000')
      return { collection: entry.slice(0, sep), path: entry.slice(sep + 1) }
    })
    .sort((a, b) => a.collection.localeCompare(b.collection) || a.path.localeCompare(b.path))
}

async function importTree(doc: ResolverDocument): Promise<{ count: number; failures: string[] }> {
  const plan = planImport(doc)
  // the import plan's diagnostics (cyclic refs, dropped alpha refs, mode
  // type mismatches, …) must not be silently discarded
  const failures: string[] = plan.warnings.map(w => `plan: ${w}`)

  // wipe: every local collection (and all of its variables) is removed —
  // the file is reconstructed entirely from the pasted tree
  const local = await figma.variables.getLocalVariableCollectionsAsync()
  for (const c of local) c.remove()

  const varMap = new Map<string, Variable>()
  const pending: { variable: Variable; values: Record<string, ImportValue>; modeIds: Map<string, string> }[] = []

  for (const c of plan.collections) {
    const collection = figma.variables.createVariableCollection(c.name)
    collection.renameMode(collection.modes[0].modeId, c.modes[0])
    for (let i = 1; i < c.modes.length; i++) collection.addMode(c.modes[i])
    // the plugin API exposes no VariableCollection.description — collection
    // metadata does not persist; variables carry the provenance round-trip

    const modeIds: Map<string, string> = new Map(
      collection.modes.map((m): [string, string] => [m.name, m.modeId])
    )

    for (const planned of c.variables) {
      const variable = figma.variables.createVariable(planned.name, collection, planned.type)
      varMap.set(`${c.name}/${planned.name}`, variable)
      // the plan's description is final — provenance (toker: prefix) and the
      // human text were serialized by the plan itself
      if (planned.description !== undefined) {
        try {
          variable.description = planned.description
        } catch (e) {
          failures.push(`${variable.name}: description — ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      pending.push({ variable, values: planned.values, modeIds })
    }
  }

  // a failed write must not abort the import — the remaining variables
  // would keep their unset placeholders; failures are surfaced instead
  for (const { variable, values, modeIds } of pending) {
    for (const [modeName, value] of Object.entries(values)) {
      const modeId = modeIds.get(modeName)
      if (!modeId) continue
      try {
        if (value.kind === 'alias') {
          const target = varMap.get(value.path)
          if (!target) {
            failures.push(`${variable.name} (${modeName}): reference "${value.path}" does not exist`)
            continue
          }
          if (variable.resolvedType === 'COLOR' && value.alpha !== undefined) {
            try {
              // numeric alpha is a 0..1 fraction — composed opacity is a
              // percentage. a referenced alpha passes the target variable's
              // value through unchanged (figma reads it as a percentage)
              if (typeof value.alpha === 'number') {
                if (value.alpha >= 0 && value.alpha <= 1) {
                  variable.setValueForMode(modeId, {
                    color: { type: 'VARIABLE_ALIAS', id: target.id },
                    opacity: value.alpha * 100
                  })
                  continue
                }
              } else {
                const numeric = varMap.get(value.alpha)
                if (numeric) {
                  variable.setValueForMode(modeId, {
                    color: { type: 'VARIABLE_ALIAS', id: target.id },
                    opacity: { type: 'VARIABLE_ALIAS', id: numeric.id }
                  })
                  continue
                }
              }
            } catch {
              // older figma runtimes reject composed writes — degrade to a
              // plain alias below
            }
          }
          variable.setValueForMode(modeId, { type: 'VARIABLE_ALIAS', id: target.id })
        } else if (value.kind === 'literal') {
          const v = value.value
          if (variable.resolvedType === 'COLOR' && typeof v === 'object' && v !== null && isColorValue(v)) {
            const color = v as Color
            const rgba: RGBA = {
              r: color.components[0],
              g: color.components[1],
              b: color.components[2],
              a: color.alpha ?? 1
            }
            variable.setValueForMode(modeId, rgba)
          } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            variable.setValueForMode(modeId, v)
          } else {
            failures.push(`${variable.name} (${modeName}): unsupported value ${JSON.stringify(v)}`)
          }
        }
      } catch (e) {
        failures.push(`${variable.name} (${modeName}): ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  }

  // verify: read every variable back — an unset value in figma shows as a
  // type placeholder ("String value"), so report exactly which variables
  // ended up without a value and of what type
  for (const { variable, values, modeIds } of pending) {
    for (const modeName of Object.keys(values)) {
      const modeId = modeIds.get(modeName)
      if (!modeId) continue
      if (variable.valuesByMode[modeId] === undefined) {
        failures.push(
          `${variable.name} (${modeName}, ${variable.resolvedType}): value is not set after import — write was rejected silently`
        )
      }
    }
  }

  // verify the collections on disk: count the variables that actually exist
  // per collection — a mismatch means the panel is showing variables this
  // import did not create
  const existing = await figma.variables.getLocalVariableCollectionsAsync()
  for (const collection of existing) {
    const plannedCount = plan.collections.find(c => c.name === collection.name)?.variables.length
    if (plannedCount !== undefined && collection.variableIds.length !== plannedCount) {
      failures.push(
        `collection "${collection.name}" has ${collection.variableIds.length} variables on disk but the plan created ${plannedCount} — stale variables from an earlier run may still be present`
      )
    }
  }

  return { count: varMap.size, failures }
}

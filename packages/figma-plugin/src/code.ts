import type { TokenTree, TokenValue } from '@token-schema/core'
import { schemaTargets, type ConstructData } from '@token-schema/core'
import { isAliasValue, isComposedValue, isPathValue, type FigmaAliasValue, type FigmaCollection, type FigmaOutput, type FigmaValue, type FigmaVariable, type FigmaVarType } from './figma-types'
import { exportTokenTree, type ExportStats } from './export'
import { planImport } from './import'

/** bumps with every change — shows up in every figma notification so a stale
 * plugin session is immediately obvious */
const BUILD = 'build-4'

console.log('[token-schema]', BUILD, 'plugin code loaded')
figma.showUI(__html__, { width: 420, height: 800 })

interface ExportMessage {
  type: 'export'
}

interface ImportMessage {
  type: 'import'
  tree: TokenTree
}

interface GenerateMessage {
  type: 'generate'
  target: string
  schemes: ConstructData['schemes']
  roles: ConstructData['roles']
}

type PluginMessage = ExportMessage | ImportMessage | GenerateMessage

figma.ui.postMessage({
  type: 'targets',
  build: BUILD,
  targets: schemaTargets.map(t => ({
    name: t.name,
    required: t.required,
    optional: t.optional,
    schemesVariants: t.schemesVariants
  }))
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
      const result = await exportSchema()
      figma.ui.postMessage({ type: 'export-result', ...result })
    } else if (msg?.type === 'import') {
      const { count, failures } = await importTree(msg.tree)
      figma.notify(`token-schema ${BUILD}: imported ${count} variables${failures.length ? ' — ' + failures.length + ' ISSUES' : ''}`)
      figma.ui.postMessage({ type: 'done', count, warnings: failures })
      await writeReport([
        `token-schema ${BUILD}`,
        `imported ${count} variables`,
        failures.length === 0 ? 'no failures — every variable was set and read back' : `failures (${failures.length}):`,
        ...failures.slice(0, 40)
      ])
    } else if (msg?.type === 'generate') {
      const target = schemaTargets.find(t => t.name === msg.target)
      if (!target) {
        figma.ui.postMessage({ type: 'error', message: `unknown target "${msg.target}"` })
        return
      }
      const { tree, issues } = target.construct({ schemes: msg.schemes, roles: msg.roles })
      // never import a broken tree — issues mean refs would not resolve and
      // the variables would come out unset
      if (issues.length > 0) {
        figma.notify(`token-schema ${BUILD}: generation failed — ${issues.length} issues`)
        figma.ui.postMessage({ type: 'error', message: issues.join('\n') })
        await writeReport([`token-schema ${BUILD} — generation FAILED with ${issues.length} issues:`, ...issues])
        return
      }
      if (Object.keys(tree).length === 0) {
        figma.ui.postMessage({ type: 'error', message: 'generation produced an empty tree' })
        return
      }
      const { count, failures } = await importTree(tree)
      figma.notify(`token-schema ${BUILD}: imported ${count} variables${failures.length ? ' — ' + failures.length + ' ISSUES' : ''}`)
      figma.ui.postMessage({ type: 'done', count, warnings: failures })
      await writeReport([
        `token-schema ${BUILD}`,
        `target: ${msg.target}`,
        ...inputSummary(msg.schemes, msg.roles),
        `imported ${count} variables`,
        failures.length === 0 ? 'no failures — every variable was set and read back' : `failures (${failures.length}):`,
        ...failures.slice(0, 40)
      ])
    }
  } catch (e) {
    const message = String(e)
    figma.notify(`token-schema ${BUILD}: ERROR — ${message.slice(0, 120)}`)
    figma.ui.postMessage({ type: 'error', message })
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


async function exportSchema(): Promise<{ tree: TokenTree; warnings: string[]; stats: ExportStats }> {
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
  return { tree, warnings: [...extractionWarnings, ...warnings], stats }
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
    return { $alias: `${capitalize(collection.name)}/${target.name}` }
  }
  if (isComposedValue(raw)) {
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

function inputSummary(schemes: ConstructData['schemes'], roles: ConstructData['roles']): string[] {
  const out: string[] = ['role bindings:']
  for (const [role, scheme] of Object.entries(roles)) {
    const palette = schemes[scheme]
    const shape = Array.isArray(palette) ? `${palette.length} colors` : palette ? `{${Object.keys(palette).join(', ')}}` : 'MISSING'
    out.push(`  ${role} → ${scheme} (${shape})`)
  }
  const unbound = Object.keys(schemes).filter(name => !Object.values(roles).includes(name))
  if (unbound.length > 0) out.push(`  schemes not bound to any role: ${unbound.join(', ')}`)
  return out
}

async function writeReport(lines: string[]): Promise<void> {
  const existing = await figma.variables.getLocalVariableCollectionsAsync()
  const survey: string[] = []
  for (const collection of existing) {
    let unset = 0
    let total = 0
    const unsetNames: string[] = []
    for (const id of collection.variableIds) {
      const variable = await figma.variables.getVariableByIdAsync(id)
      if (!variable) continue
      for (const mode of collection.modes) {
        total++
        if (variable.valuesByMode[mode.modeId] === undefined) {
          unset++
          if (unsetNames.length < 8) unsetNames.push(`${variable.name} [${mode.name}]`)
        }
      }
    }
    survey.push(
      `${collection.name}: ${collection.variableIds.length} variables, modes [${collection.modes.map(m => m.name).join(', ')}] — ${unset}/${total} UNSET${unsetNames.length > 0 ? ': ' + unsetNames.join(', ') : ''}`
    )
  }
  try {
    await figma.loadFontAsync({ family: 'Inter', style: 'Regular' })
  } catch {
    // the report falls back to the default font
  }
  const text = figma.createText()
  text.name = 'token-schema report'
  text.x = 0
  text.y = 0
  text.fontSize = 14
  text.characters = [...lines, '', 'collections on disk:', ...survey].join('\n')
  figma.currentPage.appendChild(text)
  figma.viewport.scrollAndZoomIntoView([text])
}

async function importTree(tree: TokenTree): Promise<{ count: number; failures: string[] }> {
  const plan = planImport(tree)
  // the import plan's diagnostics (cyclic refs, dropped alpha refs, mode
  // type mismatches, …) must not be silently discarded
  const failures: string[] = plan.warnings.map(w => `plan: ${w}`)

  // wipe: every local collection (and all of its variables) is removed —
  // the file is reconstructed entirely from the pasted tree
  const local = await figma.variables.getLocalVariableCollectionsAsync()
  for (const c of local) c.remove()

  const varMap = new Map<string, Variable>()
  const pending: { variable: Variable; values: Record<string, TokenValue>; modeIds: Map<string, string> }[] = []

  for (const c of plan.collections) {
    const collection = figma.variables.createVariableCollection(c.name)
    collection.renameMode(collection.modes[0].modeId, c.modes[0])
    for (let i = 1; i < c.modes.length; i++) collection.addMode(c.modes[i])

    const modeIds: Map<string, string> = new Map(
      collection.modes.map((m): [string, string] => [m.name, m.modeId])
    )

    for (const planned of c.variables) {
      const variable = figma.variables.createVariable(planned.name, collection, planned.type)
      varMap.set(`${c.name}/${planned.name}`, variable)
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
        if (isPathValue(value)) {
          const target = varMap.get(value.$path)
          if (!target) {
            failures.push(`${variable.name} (${modeName}): reference "${value.$path}" does not exist`)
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
                const numeric = varMap.get(value.alpha.$path)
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
        } else if (variable.resolvedType === 'COLOR' && typeof value === 'string' && value.startsWith('#')) {
          variable.setValueForMode(modeId, hexToRgb(value))
        } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          variable.setValueForMode(modeId, value)
        } else {
          failures.push(`${variable.name} (${modeName}): unsupported value ${JSON.stringify(value)}`)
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

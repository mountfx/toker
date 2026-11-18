import type { FigmaCollection, FigmaOutput, FigmaVariable, SchemaTree } from './types'
import { parseTokenTreeIssues, parseFigmaStateIssues } from './schema'

interface WorkNode {
  [key: string]: WorkNode | unknown
}

export interface ReverseResult {
  schema: SchemaTree
  warnings: string[]
  zodIssues: string[]
}

function isAlphaVarName(name: string): boolean {
  return name.endsWith('-alpha') || name.endsWith('-opacity')
}

function isRefValue(v: unknown): v is { $path: string } {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && '$path' in v
}

function isGroup(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !isAliasValue(v) && !isRefValue(v)
}

function setPath(tree: WorkNode, segments: string[], value: unknown): void {
  let current: WorkNode = tree
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    if (typeof current[key] !== 'object' || current[key] === null) current[key] = {}
    current = current[key] as WorkNode
  }
  const lastKey = segments[segments.length - 1]
  const existing = current[lastKey]
  if (isGroup(existing) && isGroup(value)) {
    Object.assign(existing, value)
    return
  }
  current[lastKey] = value
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function camelCase(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim()
  if (!cleaned) return 'tokens'
  const parts = cleaned.split(' ')
  const first = parts[0].charAt(0).toLowerCase() + parts[0].slice(1)
  return [first, ...parts.slice(1).map(p => p.charAt(0).toUpperCase() + p.slice(1))].join('')
}

function isAliasValue(v: unknown): v is { $alias: string } {
  return typeof v === 'object' && v !== null && '$alias' in v
}

interface CollectionInfo {
  key: string
  collection: FigmaCollection
  variantKeys: string[] | null
  needsFill?: boolean
}

interface AliasResolution {
  path: string
  strippedVariant: string | null
}

function classifyVariantKeys(collection: FigmaCollection): string[] | null {
  const groups = new Map<string, Set<string>>()
  let suffixless = 0
  for (const variable of collection.variables) {
    const parts = variable.name.split('/')
    const last = parts[parts.length - 1]
    if (isAlphaVarName(last)) continue
    const dash = last.lastIndexOf('-')
    if (dash <= 0) {
      suffixless++
      continue
    }
    const variant = last.slice(dash + 1)
    const base = [...parts.slice(0, -1), last.slice(0, dash)].join('.')
    if (!groups.has(base)) groups.set(base, new Set())
    groups.get(base)!.add(variant)
  }
  if (groups.size === 0 || suffixless > 0) return null
  const sets = [...groups.values()].map(s => [...s].sort().join(','))
  if (new Set(sets).size !== 1) return null
  return sets[0].split(',')
}

export function reverseMapFigma(figma: FigmaOutput): ReverseResult {
  const warnings: string[] = parseFigmaStateIssues(figma)
  const zodIssues: string[] = []
  const tree: WorkNode = {}

  const normalized: FigmaOutput = {
    collections: figma.collections.map(c => {
      if (c.modes.length <= 1) return c
      return {
        ...c,
        variables: c.variables.map(v => {
          if (c.modes.every(m => v.values[m] !== undefined)) return v
          const fallback = v.values.Default
          if (fallback === undefined) return v
          return { ...v, values: Object.fromEntries(c.modes.map(m => [m, fallback])) }
        })
      }
    })
  }
  figma = normalized

  if (figma.collections.length === 0) {
    warnings.push(
      'this file has no local variable collections — if your tokens come from a published library, they are not local to this file and cannot be exported'
    )
    zodIssues.push(...parseTokenTreeIssues(tree))
    return { schema: tree as SchemaTree, warnings, zodIssues }
  }

  const info = new Map<string, CollectionInfo>()
  const infoByKey = new Map<string, CollectionInfo>()
  for (const collection of figma.collections) {
    const entry: CollectionInfo = {
      key: camelCase(collection.name),
      collection,
      variantKeys: classifyVariantKeys(collection)
    }
    info.set(collection.name, entry)
    infoByKey.set(entry.key, entry)
  }

  // The variant axis comes from the "sink" multi-mode collection — the one whose
  // variables are NOT referenced by any other collection. All other multi-mode
  // collections are scheme-switching layers (their modes = the scheme axis).
  const multiMode = figma.collections.filter(c => c.modes.length > 1)
  if (multiMode.length === 0) {
    warnings.push('no multi-mode collections found — the schema will have no variant or scheme axes')
  }
  // build the reference graph: which collections reference which
  const refsInto = new Map<string, Set<string>>()
  for (const c of figma.collections) {
    const otherNames = new Set(figma.collections.filter(o => o.name !== c.name).map(o => o.name))
    for (const variable of c.variables) {
      for (const [modeKey, val] of Object.entries(variable.values)) {
        if (val !== null && typeof val === 'object' && '$alias' in val) {
          const target = (val as { $alias: string }).$alias.split('/')[0]
          if (otherNames.has(target)) {
            if (!refsInto.has(target)) refsInto.set(target, new Set())
            refsInto.get(target)!.add(c.name)
          }
        }
      }
    }
  }
  // the sink = the multi-mode collection that no other collection references
  const sinks = multiMode.filter(c => !refsInto.get(c.name)?.size)
  const contractSource = sinks.length > 0 ? sinks[sinks.length - 1] : (multiMode.length > 0 ? multiMode[multiMode.length - 1] : null)
  const variantAxis = contractSource ? contractSource.modes.map(m => m.toLowerCase()) : []
  const schemeAxes: string[][] = []
  for (const c of multiMode) {
    if (contractSource && c.name === contractSource.name) continue
    schemeAxes.push(c.modes.map(m => m.toLowerCase()))
  }
  const schemeAxisDistinct = new Set(schemeAxes.map(a => a.slice().sort().join(',')))
  if (schemeAxisDistinct.size > 1) {
    warnings.push(
      `multi-mode collections use inconsistent scheme key sets: ${schemeAxes.map(a => `[${a.join(',')}]`).join(', ')}`
    )
  }
  const schemeAxis = schemeAxes[0] ?? []

  for (const c of info.values()) {
    if (c.variantKeys !== null) {
      const keys = c.variantKeys
      const missing = variantAxis.filter(k => !keys.includes(k))
      if (missing.length > 0) {
        warnings.push(
          `collection "${c.collection.name}" is missing variants: ${missing.join(', ')} — filled with copies of the existing ones`
        )
        c.needsFill = true
        c.variantKeys = [...keys, ...missing]
      }
      const extra = c.variantKeys.filter(k => !variantAxis.includes(k))
      if (extra.length > 0) {
        warnings.push(
          `collection "${c.collection.name}" has variant keys not in the variant axis: ${extra.join(', ')} — they are kept as-is`
        )
        c.variantKeys = c.variantKeys.filter(k => variantAxis.includes(k))
      }
    }
  }

  const variantKeySets = new Map<string, string>()
  for (const [name, c] of info) {
    if (c.variantKeys) variantKeySets.set(name, c.variantKeys.join(','))
  }
  if (new Set(variantKeySets.values()).size > 1) {
    warnings.push(
      `collections use inconsistent variant key sets: ${[...variantKeySets]
        .map(([n, v]) => `${n}=[${v}]`)
        .join(', ')} — the materializer requires one shared variant axis`
    )
  }

  function isReferenceValue(v: unknown): v is { $path: string } | { $alias: string } {
    return (
      typeof v === 'object' && v !== null && !Array.isArray(v) && ('$path' in v || '$alias' in v)
    )
  }

  function referencePathOf(v: { $path: string } | { $alias: string }): string {
    if ('$path' in v) return v.$path
    const segments = v.$alias.split('/')
    const targetInfo = info.get(segments[0])
    const key = targetInfo?.key ?? camelCase(segments[0])
    const rest = segments.slice(1).join('.')
    return rest ? `${key}.${rest}` : key
  }

  function resolvePath(path: string): AliasResolution {
    const segments = path.split('.')
    const targetInfo = infoByKey.get(segments[0]) ?? info.get(segments[0])
    const key = targetInfo?.key ?? segments[0]
    const rest = segments.slice(1).join('.')
    let basePath = rest ? `${key}.${rest}` : key
    let strippedVariant: string | null = null
    if (targetInfo?.variantKeys && rest) {
      const lastDot = rest.lastIndexOf('.')
      const lastSeg = rest.slice(lastDot + 1)
      const dash = lastSeg.lastIndexOf('-')
      if (dash > 0) {
        const suffix = lastSeg.slice(dash + 1)
        if (targetInfo.variantKeys.includes(suffix)) {
          strippedVariant = suffix
          basePath = `${key}.${rest.slice(0, rest.length - suffix.length - 1)}`
        }
      } else if (targetInfo.variantKeys.includes(lastSeg)) {
        strippedVariant = lastSeg
        basePath = lastDot > 0 ? `${key}.${rest.slice(0, lastDot)}` : key
      }
    }
    return { path: basePath, strippedVariant }
  }

  function matchSchemeLiteral(composed: string, variant: string, self: string): string | null {
    for (const other of figma.collections) {
      if (other.name === self) continue
      if (other.modes.length <= 1) continue
      if (contractSource && other.name === contractSource.name) continue
      for (const v of other.variables) {
        const last = v.name.split('/').pop()!
        if (isAlphaVarName(last)) continue
        const dash = last.lastIndexOf('-')
        if (dash <= 0 || last.slice(dash + 1) !== variant) continue
        if (!other.modes.every(m => v.values[m] === composed)) continue
        const base = v.name.slice(0, v.name.length - variant.length - 1)
        return `${camelCase(other.name)}.${base.split('/').join('.')}.${variant}`
      }
    }
    return null
  }

  function findColorBase(hex: string): string | null {
    for (const other of figma.collections) {
      for (const v of other.variables) {
        for (const val of Object.values(v.values)) {
          if (val === hex) return `${camelCase(other.name)}.${v.name.split('/').join('.')}`
        }
      }
    }
    return null
  }

  function leafValue(variable: FigmaVariable, mode: string, allVariables: FigmaVariable[], c: CollectionInfo): unknown {
    const value = variable.values[mode]
    if (value === undefined) return undefined
    if (isReferenceValue(value)) {
      const resolved = resolvePath(referencePathOf(value))
      const alphaVar = allVariables?.find(v => v.name === `${variable.name}-alpha` || v.name === `${variable.name}-opacity`)
      if (alphaVar) {
        const alphaKey = Object.keys(alphaVar.values).find(k => k.toLowerCase() === mode.toLowerCase())
        const alpha = alphaKey !== undefined ? alphaVar.values[alphaKey] : undefined
        if (typeof alpha === 'number') return { $path: resolved.path, alpha }
      }
      return { $path: resolved.path }
    }
    if (typeof value === 'string' && /^#[0-9a-fA-F]{8}$/.test(value)) {
      const isContract = contractSource !== null && c.collection.name === contractSource.name
      if (isContract) {
        const matched = matchSchemeLiteral(value, mode.toLowerCase(), c.collection.name)
        if (matched !== null) return { $path: matched }
      }
      const alphaVar = allVariables?.find(v => v.name === `${variable.name}-alpha` || v.name === `${variable.name}-opacity`)
      if (alphaVar) {
        const alphaKey = Object.keys(alphaVar.values).find(k => k.toLowerCase() === mode.toLowerCase())
        const fromVar = alphaKey !== undefined ? alphaVar.values[alphaKey] : undefined
        const alpha = typeof fromVar === 'number' ? fromVar : parseInt(value.slice(7), 16) / 255
        const base = findColorBase(value.slice(0, 7))
        if (base !== null) return { $path: base, alpha }
      }
    }
    return value
  }

  function attachOpacity(token: Record<string, unknown>, variable: FigmaVariable, c: CollectionInfo): void {
    const alphaVar = c.collection.variables.find(v => v.name === `${variable.name}-alpha` || v.name === `${variable.name}-opacity`)
    if (!alphaVar) return
    for (let i = 0; i < c.collection.modes.length; i++) {
      const modeKey = c.collection.modes[i].toLowerCase()
      const alpha = alphaVar.values[c.collection.modes[i]]
      if (typeof alpha !== 'number') continue
      const entry = token[modeKey]
      if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
        ;(entry as Record<string, unknown>).alpha = alpha
      }
    }
  }

  function multiModeValues(resolutions: AliasResolution[], modeNames: string[], label: string, enclosingVariant: string | null, variable: FigmaVariable, c: CollectionInfo): unknown {
    const uniquePaths = new Set(resolutions.map(r => r.path))
    if (uniquePaths.size === 1 && new Set(resolutions.map(r => r.strippedVariant)).size === 1) {
      const { path, strippedVariant } = resolutions[0]
      let out: unknown
      if (enclosingVariant !== null && strippedVariant === enclosingVariant) out = { $path: path }
      else if (strippedVariant !== null) out = { $path: `${path}.${strippedVariant}` }
      else out = { $path: path }
      return attachUniformOpacity(out, variable, c)
    }
    const out: Record<string, unknown> = {}
    for (let i = 0; i < resolutions.length; i++) {
      const { path, strippedVariant } = resolutions[i]
      const mode = modeNames[i]
      if (strippedVariant !== null && strippedVariant === mode) out[mode] = { $path: path }
      else if (strippedVariant !== null) out[mode] = { $path: `${path}.${strippedVariant}` }
      else out[mode] = { $path: path }
    }
    return out
  }

  function attachUniformOpacity(value: unknown, variable: FigmaVariable, c: CollectionInfo): unknown {
    const alphaVar = c.collection.variables.find(v => v.name === `${variable.name}-alpha` || v.name === `${variable.name}-opacity`)
    if (!alphaVar) return value
    const alpha = alphaVar.values[c.collection.modes[0]]
    if (typeof alpha !== 'number') return value
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      ;(value as Record<string, unknown>).alpha = alpha
    }
    return value
  }

  function variableValue(variable: FigmaVariable, c: CollectionInfo, enclosingVariant: string | null, variables: FigmaVariable[]): unknown {
    const modes = c.collection.modes
    if (modes.length === 1) {
      const raw = variable.values[modes[0]]
      if (isReferenceValue(raw)) {
        const { path, strippedVariant } = resolvePath(referencePathOf(raw))
        if (enclosingVariant !== null && strippedVariant === enclosingVariant) return { $path: path }
        if (strippedVariant !== null) return { $path: `${path}.${strippedVariant}` }
        return { $path: path }
      }
      return leafValue(variable, modes[0], variables, c)
    }
    const modeNames = modes.map(m => m.toLowerCase())
    const perMode = modes.map(m => variable.values[m])
    if (!perMode.every(isReferenceValue)) {
      const allEqual = perMode.every(v => JSON.stringify(v) === JSON.stringify(perMode[0]))
      if (allEqual) return leafValue(variable, modes[0], variables, c)
      const token: WorkNode = {}
      for (let i = 0; i < modes.length; i++) {
        const raw = perMode[i]
        if (isReferenceValue(raw)) {
          const { path, strippedVariant } = resolvePath(referencePathOf(raw))
          const enclosing = modeNames[i]
          if (strippedVariant === enclosing) token[enclosing] = { $path: path }
          else if (strippedVariant !== null) token[enclosing] = { $path: `${path}.${strippedVariant}` }
          else token[enclosing] = { $path: path }
        } else {
          token[modeNames[i]] = leafValue(variable, modes[i], variables, c)
        }
      }
      return token
    }
    const resolutions = (perMode as ({ $path: string } | { $alias: string })[]).map(v =>
      resolvePath(referencePathOf(v))
    )
    const uniquePaths = new Set(resolutions.map(r => r.path))
    const uniformStripped = new Set(resolutions.map(r => r.strippedVariant))
    if (uniquePaths.size === 1 && uniformStripped.size === 1) {
      const { path, strippedVariant } = resolutions[0]
      let out: unknown
      if (enclosingVariant !== null && strippedVariant === enclosingVariant) out = { $path: path }
      else if (strippedVariant !== null) out = { $path: `${path}.${strippedVariant}` }
      else out = { $path: path }
      return attachUniformOpacity(out, variable, c)
    }
    return multiModeValues(resolutions, modeNames, `${c.key}/${variable.name}`, enclosingVariant, variable, c)
  }

  for (const collection of figma.collections) {
    const c = info.get(collection.name)!
    for (const variable of collection.variables) {
      const parts = variable.name.split('/')
      const last = parts[parts.length - 1]
      if (isAlphaVarName(last)) continue
      const dash = last.lastIndexOf('-')
      const isVariantVar = c.variantKeys !== null && dash > 0 && c.variantKeys.includes(last.slice(dash + 1))

      if (isVariantVar && c.variantKeys !== null) {
        const variant = last.slice(dash + 1)
        const token: WorkNode = {}
        const modes = c.collection.modes
        const label = `${c.key}/${variable.name}`

        if (modes.length > 1) {
          const perMode = modes.map(m => variable.values[m])
          if (!perMode.every(isReferenceValue)) {
            const firstRef = perMode.find(isReferenceValue) as { $path: string } | { $alias: string } | undefined
            if (!firstRef) {
              token[variant] = leafValue(variable, modes[0], c.collection.variables, c)
            } else {
              warnings.push(`${label}.${variant}: per-scheme values are mixed references and literals, using the reference`)
              const { path, strippedVariant } = resolvePath(referencePathOf(firstRef))
              if (strippedVariant === variant) token[variant] = { $path: path }
              else if (strippedVariant !== null) token[variant] = { $path: `${path}.${strippedVariant}` }
              else token[variant] = { $path: path }
            }
          } else {
            const resolutions = (perMode as ({ $path: string } | { $alias: string })[]).map(v =>
              resolvePath(referencePathOf(v))
            )
            token[variant] = multiModeValues(resolutions, modes.map(m => m.toLowerCase()), label, variant, variable, c)
          }
        } else {
          const raw = variable.values[modes[0]]
          if (isReferenceValue(raw)) {
            const { path, strippedVariant } = resolvePath(referencePathOf(raw))
            if (strippedVariant === variant) token[variant] = { $path: path }
            else if (strippedVariant !== null) token[variant] = { $path: `${path}.${strippedVariant}` }
            else token[variant] = { $path: path }
          } else {
            token[variant] = leafValue(variable, modes[0], c.collection.variables, c)
          }
        }
        const baseParts = [...parts.slice(0, -1), last.slice(0, dash)]
        setPath(tree, [c.key, ...baseParts], token)
        continue
      }

      const value = variableValue(variable, c, null, c.collection.variables)
      if (value === null || (typeof value === 'object' && Object.keys(value).length === 0)) {
        warnings.push(`${c.key}/${variable.name}: could not reconstruct value, skipped`)
        continue
      }
      setPath(tree, [c.key, ...parts], value)
    }
  }

  for (const c of info.values()) {
    if (c.needsFill && c.variantKeys) {
      fillIncompleteVariants(tree[c.key], c.variantKeys)
    }
  }

  function fillIncompleteVariants(node: unknown, variantKeys: string[]): void {
    if (!isGroup(node)) return
    const keys = Object.keys(node).filter(k => k !== 'description')
    const isVariantLevel = keys.length > 0 && keys.every(k => variantKeys.includes(k))
    if (isVariantLevel && keys.length < variantKeys.length) {
      const sample = node[keys[0]]
      for (const vk of variantKeys) {
        if (!keys.includes(vk)) node[vk] = JSON.parse(JSON.stringify(sample))
      }
      return
    }
    for (const v of Object.values(node)) fillIncompleteVariants(v, variantKeys)
  }

  zodIssues.push(...parseTokenTreeIssues(tree))
  return { schema: tree as SchemaTree, warnings, zodIssues }
}

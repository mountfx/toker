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

function isRefValue(v: unknown): v is { $ref: string } {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && '$ref' in v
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

  let widestAxis = 0
  for (const c of info.values()) {
    if (c.variantKeys) widestAxis = Math.max(widestAxis, c.variantKeys.length)
    if (c.collection.modes.length > 1) {
      widestAxis = Math.max(widestAxis, c.collection.modes.length)
    }
  }
  for (const c of info.values()) {
    if (c.variantKeys && c.variantKeys.length < widestAxis) {
      warnings.push(
        `collection "${c.collection.name}" has variant keys [${c.variantKeys.join(',')}] which are narrower than the widest axis (${widestAxis} keys) — exported as bare tokens with the suffix kept in the name`
      )
      c.variantKeys = null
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

  function isReferenceValue(v: unknown): v is { $ref: string } | { $alias: string } {
    return (
      typeof v === 'object' && v !== null && !Array.isArray(v) && ('$ref' in v || '$alias' in v)
    )
  }

  function referencePathOf(v: { $ref: string } | { $alias: string }): string {
    if ('$ref' in v) return v.$ref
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

  function detectWildcard(paths: string[], modeNames: string[]): string | null {
    if (paths.length < 2) return null
    const split = paths.map(p => p.split('.'))
    const length = split[0].length
    if (!split.every(s => s.length === length)) return null
    let differing: number | null = null
    for (let i = 0; i < length; i++) {
      const values = split.map(s => s[i])
      const unique = new Set(values)
      if (unique.size === 1) continue
      if (differing !== null) return null
      differing = i
    }
    if (differing === null) return null
    return [...split[0].slice(0, differing), '*', ...split[0].slice(differing + 1)].join('.')
  }

  function leafValue(variable: FigmaVariable, mode: string): unknown {
    const value = variable.values[mode]
    if (value === undefined) return undefined
    if (isReferenceValue(value)) return { $ref: resolvePath(referencePathOf(value)).path }
    return value
  }

  function multiModeRef(resolutions: AliasResolution[], modeNames: string[], label: string, enclosingVariant: string | null): unknown {
    const uniquePaths = new Set(resolutions.map(r => r.path))
    if (uniquePaths.size === 1) {
      const { path, strippedVariant } = resolutions[0]
      if (enclosingVariant !== null) {
        if (strippedVariant === enclosingVariant) return { $ref: path }
        if (strippedVariant !== null) return { $ref: `${path}.${strippedVariant}` }
      }
      return { $ref: path }
    }
    const wildcard = detectWildcard(
      resolutions.map(r => (r.strippedVariant !== null ? `${r.path}.${r.strippedVariant}` : r.path)),
      modeNames
    )
    if (wildcard !== null) return { $ref: wildcard }
    warnings.push(`${label}: per-mode values differ without a reconstructable pattern, using the first mode`)
    const { path, strippedVariant } = resolutions[0]
    if (strippedVariant !== null) return { $ref: `${path}.${strippedVariant}` }
    return { $ref: path }
  }

  function variableValue(variable: FigmaVariable, c: CollectionInfo, enclosingVariant: string | null): unknown {
    const modes = c.collection.modes
    if (modes.length === 1) {
      const raw = variable.values[modes[0]]
      if (isReferenceValue(raw)) {
        const { path, strippedVariant } = resolvePath(referencePathOf(raw))
        if (enclosingVariant !== null && strippedVariant === enclosingVariant) return { $ref: path }
        if (strippedVariant !== null) return { $ref: `${path}.${strippedVariant}` }
        return { $ref: path }
      }
      return leafValue(variable, modes[0])
    }
    const modeNames = modes.map(m => m.toLowerCase())
    const perMode = modes.map(m => variable.values[m])
    if (!perMode.every(isReferenceValue)) {
      const allEqual = perMode.every(v => JSON.stringify(v) === JSON.stringify(perMode[0]))
      if (allEqual) return leafValue(variable, modes[0])
      const token: WorkNode = {}
      for (let i = 0; i < modes.length; i++) {
        const raw = perMode[i]
        if (isReferenceValue(raw)) {
          const { path, strippedVariant } = resolvePath(referencePathOf(raw))
          const enclosing = modeNames[i]
          if (strippedVariant === enclosing) token[enclosing] = { $ref: path }
          else if (strippedVariant !== null) token[enclosing] = { $ref: `${path}.${strippedVariant}` }
          else token[enclosing] = { $ref: path }
        } else {
          token[modeNames[i]] = leafValue(variable, modes[i])
        }
      }
      return token
    }
    const resolutions = (perMode as ({ $ref: string } | { $alias: string })[]).map(v =>
      resolvePath(referencePathOf(v))
    )
    return multiModeRef(resolutions, modeNames, `${c.key}/${variable.name}`, enclosingVariant)
  }

  for (const collection of figma.collections) {
    const c = info.get(collection.name)!
    for (const variable of collection.variables) {
      const parts = variable.name.split('/')
      const last = parts[parts.length - 1]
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
            const firstRef = perMode.find(isReferenceValue) as { $ref: string } | { $alias: string } | undefined
            if (!firstRef) {
              token[variant] = leafValue(variable, modes[0])
            } else {
              warnings.push(`${label}.${variant}: per-scheme values are mixed references and literals, using the reference`)
              const { path, strippedVariant } = resolvePath(referencePathOf(firstRef))
              if (strippedVariant === variant) token[variant] = { $ref: path }
              else if (strippedVariant !== null) token[variant] = { $ref: `${path}.${strippedVariant}` }
              else token[variant] = { $ref: path }
            }
          } else {
            const resolutions = (perMode as ({ $ref: string } | { $alias: string })[]).map(v =>
              resolvePath(referencePathOf(v))
            )
            token[variant] = multiModeRef(resolutions, modes.map(m => m.toLowerCase()), label, variant)
          }
        } else {
          const raw = variable.values[modes[0]]
          if (isReferenceValue(raw)) {
            const { path, strippedVariant } = resolvePath(referencePathOf(raw))
            if (strippedVariant === variant) token[variant] = { $ref: path }
            else if (strippedVariant !== null) token[variant] = { $ref: `${path}.${strippedVariant}` }
            else token[variant] = { $ref: path }
          } else {
            token[variant] = leafValue(variable, modes[0])
          }
        }
        const baseParts = [...parts.slice(0, -1), last.slice(0, dash)]
        setPath(tree, [c.key, ...baseParts], token)
        continue
      }

      const value = variableValue(variable, c, null)
      setPath(tree, [c.key, ...parts], value)
    }
  }

  zodIssues.push(...parseTokenTreeIssues(tree))
  return { schema: tree as SchemaTree, warnings, zodIssues }
}

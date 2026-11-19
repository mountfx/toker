import { parseTokenTree } from './schema'
import { isHex, normalizeHex, toOklchString, toPx } from './colors'
import {
  SchemaTree,
  SchemaValue,
  ResolvedTree,
  ResolvedToken,
  ResolvedValue,
  ResolvedOutput,
  TokenKind,
  FigmaOutput,
  FigmaCollection,
  FigmaVariable,
  FigmaValue,
  ValidationError
} from './types'

type VariantValues = Record<string, ResolvedValue>

interface TokenInfo {
  description?: string
  variants?: VariantValues
  value?: ResolvedValue
}

type ValueResult = { type: 'value'; value: ResolvedValue } | { type: 'expansion'; variants: VariantValues }

export interface Materialized {
  resolved: ResolvedOutput
  figma: FigmaOutput
  contract: {
    node: string
    variants: string[]
    tokens: Record<string, { description?: string; variants: VariantValues }>
  }
  groups: Record<string, Record<string, ResolvedValue>>
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function isRef(v: unknown): v is { $path: string; alpha?: number; offset?: string | number } {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && '$path' in v
}

function isPlaceholderKeyword(v: unknown): v is 'color' | 'number' | 'string' {
  return v === 'color' || v === 'number' || v === 'string'
}

function isGroup(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !isRef(v)
}

function stripDescription(node: Record<string, unknown>): string[] {
  return Object.keys(node).filter(k => k !== 'description')
}

export function materializeTree(schemaJson: unknown, data: unknown): Materialized {
  const tree: SchemaTree = parseTokenTree(schemaJson)
  const dataRoot = (data ?? {}) as Record<string, unknown>
  const issues: string[] = []
  const fail = (): void => {
    if (issues.length > 0) throw new ValidationError(issues)
  }

  const topLevelNames = Object.keys(tree)
  if (topLevelNames.length === 0) issues.push('schema tree is empty')

  const refsByOrigin = new Map<string, Set<string>>()
  const collectRefs = (node: unknown, origin: string): void => {
    if (isRef(node)) {
      const first = node.$path.split('.')[0]
      if (!refsByOrigin.has(origin)) refsByOrigin.set(origin, new Set())
      refsByOrigin.get(origin)!.add(first)
      return
    }
    if (!isGroup(node)) return
    for (const v of Object.values(node)) collectRefs(v, origin)
  }
  for (const name of topLevelNames) collectRefs(tree[name], name)

  const referencedFromOther = (name: string): boolean => {
    for (const other of topLevelNames) {
      if (other === name) continue
      if (refsByOrigin.get(other)?.has(name)) return true
    }
    return false
  }
  const exposed = topLevelNames.filter(n => !referencedFromOther(n))
  if (exposed.length === 0) issues.push('no exposed top-level node found (every node is referenced by another)')

  function resolveInSchema(path: string): unknown {
    let current: unknown = tree
    for (const segment of path.split('.')) {
      if (!isGroup(current)) return undefined
      current = (current as Record<string, unknown>)[segment]
      if (current === undefined) return undefined
    }
    return current
  }

  let contractNode: string | null = null
  let axis: string[] = []

  const candidateNodes: { name: string; keys: string[] }[] = []

  for (const name of exposed) {
    const candidates: string[][] = []
    const follow = (node: unknown, depth: number): void => {
      if (depth > 16) return
      if (isRef(node)) {
        const target = resolveInSchema(node.$path)
        if (isGroup(target)) candidates.push(stripDescription(target))
        return
      }
      if (!isGroup(node)) return
      const keys = stripDescription(node)
      const allValueLevel = Object.values(node).every(v => !isGroup(v))
      if (keys.length > 0 && allValueLevel) {
        candidates.push(keys)
        return
      }
      for (const v of Object.values(node)) follow(v, depth + 1)
    }
    for (const value of Object.values(tree[name] as Record<string, unknown>)) follow(value, 0)
    if (candidates.length === 0) continue
    const signature = (keys: string[]): string => keys.slice().sort().join(',')
    if (!candidates.every(c => signature(c) === signature(candidates[0]))) continue
    candidateNodes.push({ name, keys: candidates[0] })
  }

  if (candidateNodes.length === 0) {
    issues.push('no contract layer found: an exposed node expanding variant-keyed tokens is required')
  } else {
    const last = candidateNodes[candidateNodes.length - 1]
    contractNode = last.name
    axis = last.keys
  }
  fail()
  if (axis.length === 0) {
    issues.push('variant axis is empty')
    fail()
  }

  const schemeCandidates: { path: string; keys: string[] }[] = []
  const walkSchemeMaps = (node: unknown, path: string, depth: number): void => {
    if (depth > 16 || !isGroup(node)) return
    const keys = stripDescription(node)
    if (keys.slice().sort().join(',') === axis.slice().sort().join(',')) {
      for (const v of Object.values(node)) {
        if (!isGroup(v)) continue
        const vKeys = stripDescription(v)
        const allValueLevel = Object.values(v).every(cv => !isGroup(cv))
        if (vKeys.length > 0 && allValueLevel) {
          schemeCandidates.push({ path: `${path}.${vKeys.join('.')}`, keys: vKeys })
        } else if (vKeys.length > 0) {
          issues.push(`"${path}.${vKeys.join('.')}": nested groups inside variant values are not supported`)
        }
      }
      return
    }
    for (const [childName, v] of Object.entries(node)) walkSchemeMaps(v, `${path}.${childName}`, depth + 1)
  }
  for (const name of topLevelNames) walkSchemeMaps(tree[name], name, 0)

  let schemeAxis: string[] = []
  if (schemeCandidates.length > 0) {
    const signature = (keys: string[]): string => keys.slice().sort().join(',')
    const first = schemeCandidates[0].keys
    const inconsistent = schemeCandidates.filter(c => signature(c.keys) !== signature(first))
    if (inconsistent.length > 0) {
      issues.push(
        `inconsistent scheme key sets: ${schemeCandidates.map(c => `${c.path}=[${c.keys.join(',')}]`).join(', ')} — all scheme-maps must use the same key set`
      )
    } else {
      schemeAxis = first
    }
    fail()
  }
  const isSchemeMapShape = (v: unknown): boolean => {
    if (schemeAxis.length === 0 || !isGroup(v)) return false
    const keys = stripDescription(v)
    return keys.length === schemeAxis.length && keys.every(k => schemeAxis.includes(k))
  }

  const isVariantToken = (node: unknown, logicalPath: string): boolean => {
    if (!isGroup(node)) return false
    const keys = stripDescription(node)
    if (keys.length !== axis.length || !keys.every(k => axis.includes(k))) return false
    for (const v of Object.values(node)) {
      if (isGroup(v) && !isSchemeMapShape(v)) return false
    }
    return true
  }

  const descriptionsByVar = new Map<string, string>()
  const tokenCache = new Map<string, TokenInfo>()

  function varNameFor(path: string[], variant: string | null): string {
    const collection = capitalize(path[0])
    const rest = path.slice(1)
    if (variant !== null) {
      const token = rest[rest.length - 1]
      return `${collection}/${[...rest.slice(0, -1), `${token}-${variant}`].join('/')}`
    }
    return `${collection}/${rest.join('/')}`
  }

  function collectionOf(topLevel: string): string {
    return capitalize(topLevel)
  }

  function lookupData(path: string): unknown {
    let current: unknown = dataRoot
    for (const segment of path.split('.')) {
      if (!isGroup(current)) return undefined
      current = (current as Record<string, unknown>)[segment]
      if (current === undefined) return undefined
    }
    return current
  }

  function typedLeaf(raw: unknown, placeholder: string | null, logicalPath: string, figmaVar: string): ResolvedValue {
    if (placeholder === 'color') {
      if (typeof raw !== 'string' || !isHex(raw)) {
        issues.push(`data at "${logicalPath}" must be a hex color, got ${JSON.stringify(raw)}`)
        return { kind: 'STRING', value: '', chain: [] }
      }
      const hex = normalizeHex(raw)
      return { kind: 'COLOR', value: hex, oklch: toOklchString(hex), chain: [] }
    }
    if (placeholder === 'number') {
      if (typeof raw !== 'number') {
        issues.push(`data at "${logicalPath}" must be a number`)
        return { kind: 'STRING', value: '', chain: [] }
      }
      return { kind: 'FLOAT', value: raw, chain: [] }
    }
    if (placeholder === 'string') {
      if (typeof raw !== 'string') {
        issues.push(`data at "${logicalPath}" must be a string`)
        return { kind: 'STRING', value: '', chain: [] }
      }
      return { kind: 'STRING', value: raw, chain: [] }
    }
    if (typeof raw === 'number') return { kind: 'FLOAT', value: raw, chain: [] }
    if (typeof raw === 'string') {
      if (isHex(raw)) {
        const hex = normalizeHex(raw)
        return { kind: 'COLOR', value: hex, oklch: toOklchString(hex), chain: [] }
      }
      const px = toPx(raw)
      if (px !== null) return { kind: 'FLOAT', value: px, raw, chain: [] }
      return { kind: 'STRING', value: raw, chain: [] }
    }
    issues.push(`value at "${logicalPath}" has unsupported type`)
    return { kind: 'STRING', value: '', chain: [] }
  }

  function materializeLeafValue(value: SchemaValue, logicalPath: string, figmaVar: string, variant: string | null): ResolvedValue {
    void figmaVar
    if (isPlaceholderKeyword(value)) {
      const filled = lookupData(logicalPath)
      if (filled === undefined) {
        issues.push(`missing data for placeholder "${value}" at "${logicalPath}"`)
        return { kind: 'STRING', value: '', chain: [] }
      }
      return typedLeaf(filled, value, logicalPath, figmaVar)
    }
    return typedLeaf(value, null, logicalPath, figmaVar)
  }

  function materializeValue(value: SchemaValue, logicalPath: string, variant: string | null, originTop: string, figmaVar: string, seen: string[]): ValueResult {
    if (isRef(value)) return materializeRefResult(value.$path, value.alpha, value.offset, logicalPath, variant, originTop, seen)
    if (isGroup(value) && isSchemeMapShape(value)) {
      const per: Record<string, ResolvedValue> = {}
      let first: ResolvedValue | null = null
      for (const key of schemeAxis) {
        const entry = (value as Record<string, unknown>)[key] as SchemaValue | undefined
        if (entry === undefined) {
          issues.push(`scheme-map at "${logicalPath}" is missing scheme "${key}"`)
          continue
        }
        const result = materializeValue(entry, `${logicalPath}.${key}`, variant, originTop, '', seen)
        if (result.type !== 'value') continue
        per[key] = result.value
        if (first === null) first = result.value
      }
      if (first === null) {
        return { type: 'value', value: { kind: 'STRING', value: '', chain: [] } }
      }
      return { type: 'value', value: { ...first, perScheme: per } }
    }
    return { type: 'value', value: materializeLeafValue(value, logicalPath, figmaVar, variant) }
  }

  function materializeRefResult(path: string, alpha: number | undefined, offset: string | number | undefined, logicalPath: string, variant: string | null, originTop: string, seen: string[]): ValueResult {
    if (seen.includes(path)) {
      issues.push(`cyclic reference chain involving "${path}"`)
      return { type: 'value', value: { kind: 'STRING', value: '', chain: [] } }
    }

    const target = navigate(path, variant, seen)
    if (!target) {
      return { type: 'value', value: { kind: 'STRING', value: '', chain: [] } }
    }
    const { resolvedPath, variant: resolvedVariant } = target

    const targetToken = ensureToken(resolvedPath, originTop, [...seen, path])

    if (targetToken.variants !== undefined) {
      if (resolvedVariant !== null) {
        const value = targetToken.variants[resolvedVariant]
        if (!value) {
          issues.push(`variant token "${resolvedPath}" is missing variant "${resolvedVariant}"`)
          return { type: 'value', value: { kind: 'STRING', value: '', chain: [] } }
        }
        const applied = applyModifiers(value, alpha, offset, logicalPath, resolvedPath, resolvedVariant)
        if (offset !== undefined) return applied
        const { perScheme: _stripped, ...clean } = applied.value
        void _stripped
        return {
          type: 'value',
          value: { ...clean, refTarget: composedRefTarget(alpha, value, clean, `${resolvedPath}.${resolvedVariant}`) }
        }
      }
      const expanded: VariantValues = {}
      for (const key of axis) {
        const value = targetToken.variants[key]
        if (!value) continue
        const applied = applyModifiers(value, alpha, offset, logicalPath, resolvedPath, key)
        if (applied.type !== 'value') continue
        const { perScheme: _clean, ...cleanValue } = applied.value as ResolvedValue & { perScheme?: ResolvedValue }
        void _clean
        expanded[key] = { ...(cleanValue as ResolvedValue), refTarget: composedRefTarget(alpha, value, cleanValue as ResolvedValue, `${resolvedPath}.${key}`) }
      }
      return { type: 'expansion', variants: expanded }
    }

    const value = targetToken.value
    if (!value) {
      issues.push(`token "${resolvedPath}" did not materialize`)
      return { type: 'value', value: { kind: 'STRING', value: '', chain: [] } }
    }
    const applied = applyModifiers(value, alpha, offset, logicalPath, resolvedPath, null)
    if (offset !== undefined) return { type: 'value', value: applied.value }
    const { perScheme: _strippedScheme, ...cleanValue } = applied.value
    void _strippedScheme
    return { type: 'value', value: { ...cleanValue, refTarget: composedRefTarget(alpha, value, cleanValue, resolvedPath) } }
  }

  // composedRefTarget picks the reference target for native composed emission:
  // a { $path, alpha } figma value must point at a variable whose own value
  // carries no alpha, otherwise the alpha would be applied twice on import.
  // - when this hop declares alpha: only safe if the target itself is alpha-free
  // - when alpha flows through from deeper in the chain: keep the deeper
  //   alpha-free target instead of overwriting it with this hop
  function composedRefTarget(alpha: number | undefined, base: ResolvedValue, clean: ResolvedValue, hop: string): string | undefined {
    if (alpha !== undefined) return base.alpha !== undefined ? undefined : hop
    if (clean.alpha !== undefined && clean.refTarget !== undefined) return clean.refTarget
    return hop
  }

  function applyModifiers(base: ResolvedValue, alpha: number | undefined, offset: string | number | undefined, logicalPath: string, resolvedPath: string, resolvedVariant: string | null): { type: 'value'; value: ResolvedValue } {
    if (alpha !== undefined) {
      if (base.kind !== 'COLOR') {
        issues.push(`reference "${logicalPath}" has "alpha" but its target "${resolvedPath}" is not a color token`)
        return { type: 'value', value: base }
      }
      const alphaByte = Math.round(alpha * 255).toString(16).padStart(2, '0')
      const hex = `#${String(base.value).replace('#', '').slice(0, 6)}${alphaByte}`
      const oklch = (base.oklch ?? '').replace(/\)$/, ` / ${alpha})`)
      return {
        type: 'value',
        value: { ...base, value: hex, oklch, alpha, chain: [...base.chain] }
      }
    }
    if (offset !== undefined) {
      if (base.kind !== 'FLOAT') {
        issues.push(`reference "${logicalPath}" has "offset" but its target "${resolvedPath}" is not a length token`)
        return { type: 'value', value: base }
      }
      const basePx = toPx(base.raw ?? String(base.value))
      const offsetValue = typeof offset === 'number' ? offset : toPx(offset)
      if (basePx === null || offsetValue === null) {
        issues.push(`reference "${logicalPath}" has an invalid offset`)
        return { type: 'value', value: base }
      }
      const sign = typeof offset === 'string' && offset.startsWith('-') ? -1 : 1
      const computed = basePx + sign * Math.abs(offsetValue)
      return {
        type: 'value',
        value: {
          kind: 'FLOAT',
          value: Number(computed.toFixed(4)),
          chain: [...base.chain],
          calc: { base: resolvedPath, offset: typeof offset === 'number' ? `${offset}px` : offset }
        }
      }
    }
    return { type: 'value', value: base }
  }

  function navigate(path: string, variant: string | null, seen: string[]): { resolvedPath: string; variant: string | null } | null {
    const segments = path.split('.')
    let current: unknown = tree
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      if (!isGroup(current)) {
        issues.push(`reference "${path}" does not resolve`)
        return null
      }
      const next = (current as Record<string, unknown>)[segment]
      if (next === undefined) {
        issues.push(`reference "${path}" does not resolve`)
        return null
      }
      current = next
      const pathSoFar = segments.slice(0, i + 1).join('.')
      if (isVariantToken(current, pathSoFar)) {
        const remaining = segments.slice(i + 1)
        if (remaining.length === 0) {
          return { resolvedPath: pathSoFar, variant }
        }
        if (remaining.length === 1 && axis.includes(remaining[0])) {
          return { resolvedPath: pathSoFar, variant: remaining[0] }
        }
        issues.push(`reference "${path}" does not resolve (invalid variant key "${remaining[0]}")`)
        return null
      }
    }
    if (isGroup(current)) {
      issues.push(`reference "${path}" points at a group; refs must target tokens`)
      return null
    }
    return { resolvedPath: path, variant }
  }

  function ensureToken(logicalPath: string, originTop: string, seen: string[]): TokenInfo {
    const cached = tokenCache.get(logicalPath)
    if (cached) return cached
    const pending: TokenInfo = {}
    tokenCache.set(logicalPath, pending)

    const node = resolveInSchema(logicalPath)
    if (node === undefined) {
      issues.push(`token "${logicalPath}" does not resolve`)
      return pending
    }
    const path = logicalPath.split('.')
    const tokenName = path[path.length - 1]
    void tokenName

    if (isVariantToken(node, logicalPath)) {
      const record = node as Record<string, unknown>
      const description = typeof record.description === 'string' ? record.description : undefined
      const variants: VariantValues = {}
      const info: TokenInfo = { ...(description !== undefined ? { description } : {}), variants }
      tokenCache.set(logicalPath, info)
      if (description !== undefined) {
        for (const key of axis) {
          descriptionsByVar.set(`${logicalPath}.${key}`, description)
        }
      }
      for (const key of axis) {
        const variantPath = `${logicalPath}.${key}`
        if (record[key] === undefined) {
          issues.push(`variant token "${logicalPath}" is missing variant "${key}"`)
          continue
        }
        const result = materializeValue(record[key] as SchemaValue, variantPath, key, originTop, '', [...seen, logicalPath])
        if (result.type === 'value') {
          const value = result.value
          value.chain = [variantPath, ...value.chain]
          variants[key] = value
        }
      }
      return info
    }

    if (isGroup(node)) {
      const info: TokenInfo = {}
      tokenCache.set(logicalPath, info)
      for (const [name] of Object.entries(node)) {
        ensureToken([...path, name].join('.'), originTop, seen)
      }
      return info
    }

    const result = materializeValue(node as SchemaValue, logicalPath, null, originTop, '', [...seen, logicalPath])
    const info: TokenInfo = {}
    tokenCache.set(logicalPath, info)
    if (result.type === 'expansion') {
      const variants: VariantValues = {}
      for (const [key, inner] of Object.entries(result.variants)) {
        const variantLogicalPath = `${logicalPath}.${key}`
        variants[key] = { ...inner, chain: [variantLogicalPath, ...inner.chain] }
      }
      info.variants = variants
    } else {
      const value = result.value
      value.chain = [logicalPath, ...value.chain]
      info.value = value
    }
    return info
  }

  fail()

  const resolvedTree: ResolvedTree = {}
  for (const name of topLevelNames) {
    resolvedTree[name] = buildNode(name, [name]) as ResolvedTree
  }

  function buildNode(name: string, path: string[]): ResolvedToken | ResolvedTree {
    const logicalPath = path.join('.')
    const node = resolveInSchema(logicalPath)
    if (isVariantToken(node, logicalPath)) {
      const info = ensureToken(logicalPath, name, [])
      const out: ResolvedToken = {}
      if (info.description !== undefined) out.description = info.description
      if (info.variants !== undefined) out.variants = info.variants
      if (info.value !== undefined) out.value = info.value
      return out
    }
    const info = ensureToken(logicalPath, name, [])
    const out: ResolvedToken = {}
    if (info.description !== undefined) out.description = info.description
    if (info.variants !== undefined) out.variants = info.variants
    if (info.value !== undefined) out.value = info.value
    if (!isGroup(node)) return out
    const children: ResolvedTree = {}
    for (const [childName] of Object.entries(node as Record<string, unknown>)) {
      children[childName] = buildNode(childName, [...path, childName])
    }
    return children
  }

  fail()

  const usesSchemesIn = (node: unknown): boolean => {
    if (!isGroup(node)) return false
    for (const value of Object.values(node)) {
      if (!isGroup(value)) continue
      if ('perScheme' in value) return true
      if (usesSchemesIn(value)) return true
    }
    return false
  }

  const figmaCollections: FigmaCollection[] = []
  for (const name of topLevelNames) {
    const isExposed = exposed.includes(name)
    const nodeUsesSchemes = usesSchemesIn(resolvedTree[name])
    const collection: FigmaCollection = {
      name: collectionOf(name),
      modes: ['Default'],
      hiddenFromPublishing: !isExposed,
      variables: []
    }
    if (name === contractNode) {
      collection.modes = axis.map(capitalize)
      if (nodeUsesSchemes) issues.push(`contract node "${name}" must not contain scheme-switching tokens`)
    } else if (nodeUsesSchemes) {
      collection.modes = schemeAxis.map(capitalize)
    }
    compileVariables(resolvedTree[name], [], collection, name === contractNode, nodeUsesSchemes, collection.modes)
    figmaCollections.push(collection)
  }

  function compileVariables(node: unknown, prefix: string[], collection: FigmaCollection, isContract: boolean, nodeUsesSchemes: boolean, collectionModes: string[]): void {
    if (!isGroup(node)) return
    for (const [name, child] of Object.entries(node)) {
      const record = child as Record<string, unknown>
      if (!isGroup(record)) continue
      const varName = [...prefix, name].join('/')
      if (record.variants !== undefined && isGroup(record.variants)) {
        const variants = record.variants as VariantValues
        if (isContract) {
          const variable: FigmaVariable = { name: varName, type: kindOfVariant(variants), values: {} }
          for (const [key, value] of Object.entries(variants)) {
            variable.values[capitalize(key)] = figmaValue(value)
          }
          collection.variables.push(variable)
          if (hasAlpha(variants)) {
            const alphaVariable: FigmaVariable = { name: `${varName}-alpha`, type: 'FLOAT', values: {} }
            for (const [key, value] of Object.entries(variants)) {
              alphaVariable.values[capitalize(key)] = value.alpha ?? 1
            }
            collection.variables.push(alphaVariable)
          }
          continue
        }
        for (const [key, value] of Object.entries(variants)) {
          const variable: FigmaVariable = { name: `${varName}-${key}`, type: value.kind, values: {} }
          if (nodeUsesSchemes && value.perScheme) {
            for (const [sibling, per] of Object.entries(value.perScheme)) {
              variable.values[capitalize(sibling)] = figmaValue(per)
            }
          } else {
            variable.values.Default = figmaValue(value)
          }
          collection.variables.push(variable)
          if (value.alpha !== undefined) {
            const alphaVariable: FigmaVariable = { name: `${varName}-${key}-alpha`, type: 'FLOAT', values: {} }
            for (const mode of collection.modes) alphaVariable.values[mode] = value.alpha
            collection.variables.push(alphaVariable)
          }
        }
        continue
      }
      if (record.value !== undefined && isGroup(record.value)) {
        const value = record.value as unknown as ResolvedValue
        const variable: FigmaVariable = { name: varName, type: value.kind, values: {} }
        if (nodeUsesSchemes && value.perScheme) {
          for (const [sibling, per] of Object.entries(value.perScheme)) {
            variable.values[capitalize(sibling)] = figmaValue(per)
          }
        } else if (collectionModes.length > 1 && !isContract) {
          for (const mode of collectionModes) variable.values[mode] = figmaValue(value)
        } else {
          variable.values.Default = figmaValue(value)
        }
        collection.variables.push(variable)
        if (value.alpha !== undefined) {
          const alphaVariable: FigmaVariable = { name: `${varName}-alpha`, type: 'FLOAT', values: {} }
          if (collectionModes.length > 1) {
            for (const mode of collectionModes) alphaVariable.values[mode] = value.alpha
          } else {
            alphaVariable.values.Default = value.alpha
          }
          collection.variables.push(alphaVariable)
        }
        continue
      }
      compileVariables(child, [...prefix, name], collection, isContract, nodeUsesSchemes, collectionModes)
    }
  }

  function hasAlpha(values: VariantValues): boolean {
    return Object.values(values).some(v => v.alpha !== undefined)
  }

  function kindOfVariant(values: VariantValues): TokenKind {
    const first = Object.values(values)[0]
    return first ? first.kind : 'STRING'
  }

  function figmaValue(value: ResolvedValue): FigmaValue {
    if (value.alpha !== undefined && value.kind === 'COLOR') {
      if (value.refTarget) return { $path: value.refTarget, alpha: value.alpha }
      return value.value as string
    }
    if (value.refTarget) return { $path: value.refTarget }
    return value.kind === 'COLOR' ? (value.value as string) : value.value
  }

  const contractTokens: Record<string, { description?: string; variants: VariantValues }> = {}
  if (contractNode !== null) collectContract(resolvedTree[contractNode], [])

  function collectContract(node: unknown, prefix: string[]): void {
    if (!isGroup(node)) return
    for (const [name, child] of Object.entries(node)) {
      const record = child as Record<string, unknown>
      if (!isGroup(record)) continue
      if (record.variants !== undefined && isGroup(record.variants)) {
        const variants = record.variants as VariantValues
        let description = record.description !== undefined ? (record.description as string) : undefined
        if (description === undefined) {
          const sample = Object.values(variants)[0] as ResolvedValue
          const sourceVar = sample?.chain?.[1]
          if (sourceVar !== undefined) description = descriptionsByVar.get(sourceVar)
        }
        contractTokens[[...prefix, name].join('.')] = {
          ...(description !== undefined ? { description } : {}),
          variants
        }
        continue
      }
      if (record.value !== undefined && isGroup(record.value)) {
        const value = record.value as unknown as ResolvedValue
        const sourceVar = value.chain[1]
        const description = sourceVar !== undefined ? descriptionsByVar.get(sourceVar) : undefined
        contractTokens[[...prefix, name].join('.')] = {
          ...(description !== undefined ? { description } : {}),
          variants: Object.fromEntries(axis.map(v => [v, value]))
        }
        continue
      }
      collectContract(child, [...prefix, name])
    }
  }

  const groups: Record<string, Record<string, ResolvedValue>> = {}
  for (const name of exposed) {
    if (name === contractNode) continue
    const out: Record<string, ResolvedValue> = {}
    groups[name] = out
    collectGroupTokens(resolvedTree[name], name, [])
  }

  function collectGroupTokens(node: unknown, groupName: string, prefix: string[]): void {
    if (!isGroup(node)) return
    for (const [name, child] of Object.entries(node)) {
      const record = child as Record<string, unknown>
      if (!isGroup(record)) continue
      if (record.value !== undefined && isGroup(record.value)) {
        groups[groupName][[...prefix, name].join('.')] = record.value as unknown as ResolvedValue
        continue
      }
      if (record.variants !== undefined) continue
      collectGroupTokens(child, groupName, [...prefix, name])
    }
  }

  for (const name of topLevelNames) stripInternals(resolvedTree[name])

  function stripInternals(node: unknown): void {
    if (!isGroup(node)) return
    for (const value of Object.values(node)) {
      if (!isGroup(value)) continue
      const record = value as Record<string, unknown>
      delete record.refTarget
      if (isGroup(record.perScheme)) {
        for (const per of Object.values(record.perScheme)) {
          if (isGroup(per)) delete (per as Record<string, unknown>).refTarget
        }
      }
      if (isGroup(record.variants)) {
        for (const v of Object.values(record.variants)) stripInternals(v)
      }
      stripInternals(record)
    }
  }

  fail()

  return {
    resolved: {
      meta: {
        variants: axis,
        schemes: schemeAxis,
        defaultScheme: schemeAxis[0] ?? '',
        contractNode: contractNode ?? ''
      },
      tree: resolvedTree
    },
    figma: { collections: figmaCollections },
    contract: { node: contractNode ?? '', variants: axis, tokens: contractTokens },
    groups
  }
}

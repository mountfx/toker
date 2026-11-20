import { isAliasValue } from '../expression'
import { camelName, createNameScope, escapeKeyword, pascalName, type NameScope } from './naming'
import { isTreeToken, resolveNode, type Tree, type TreeToken } from '../tree'

/**
 * The nested model the code targets (SwiftUI, Kotlin) render from, built from
 * a walked DTCG tree: groups become namespaces, tokens become leaf
 * properties, and mode-map tokens become mode namespaces inside their
 * collection. Identifiers are claimed once, upfront, so references resolve
 * to the exact names that get emitted. Derived tokens (formula/colorOp)
 * become computed properties; references to per-mode tokens resolve within
 * the current mode namespace.
 */

export interface TokenLeaf {
  kind: 'leaf'
  path: string[]
  /** single value, or per-mode values keyed by figma mode names */
  value: string | number | boolean | object
  modeValues?: Record<string, string | number | boolean | object>
  /** promoted per-mode reference: the leaf references a per-mode token */
  promoted?: boolean
  provenance?: {
    formula?: string
    colorOp?: Record<string, unknown>
    alpha?: number | string
    offset?: string | number
  }
  modeProvenance?: Record<string, {
    formula?: string
    colorOp?: Record<string, unknown>
    alpha?: number | string
    offset?: string | number
  }>
  type: string
  id: LeafId
}

export interface LeafId {
  single?: string
  modes?: Map<string, string>
}

export interface NamespaceNode {
  kind: 'namespace'
  path: string[]
  declared: string
  identifier: string
  /** the collection's mode names (verbatim), inherited by the whole subtree */
  modes: string[]
  children: StructureNode[]
  modeLeaves: TokenLeaf[]
  modeDeclarations: { mode: string; declared: string }[]
}

export type StructureNode = NamespaceNode | TokenLeaf

export interface Structure {
  collections: NamespaceNode[]
  lookup(path: string[]): LeafId | undefined
}

const ROOT = 'Tokens'

export function buildStructure(
  tree: Tree,
  entries: import('./walk').WalkEntry[],
  warnings: string[],
  keywords: Set<string>
): Structure {
  const collectionMap = new Map<string, NamespaceNode>()
  const lookupExact = new Map<string, LeafId>()
  const lookupLower = new Map<string, LeafId>()
  const register = (path: string[], id: LeafId): void => {
    const key = path.join('.')
    lookupExact.set(key, id)
    lookupLower.set(key.toLowerCase(), id)
  }

  function ensureNamespace(
    parent: NamespaceNode | null,
    segment: string,
    modes: string[],
    path: string[]
  ): NamespaceNode {
    if (parent === null) {
      const existing = collectionMap.get(segment)
      if (existing) return existing
    } else {
      const existing = parent.children.find(
        (c): c is NamespaceNode => c.kind === 'namespace' && c.path[c.path.length - 1] === segment
      )
      if (existing) return existing
    }
    const ns: NamespaceNode = {
      kind: 'namespace',
      path,
      declared: '',
      identifier: '',
      modes,
      children: [],
      modeLeaves: [],
      modeDeclarations: []
    }
    if (parent === null) collectionMap.set(segment, ns)
    else parent.children.push(ns)
    return ns
  }

  for (const entry of entries) {
    const [collectionKey, ...rest] = entry.path
    const modes = entry.modes
    const ns = ensureNamespace(null, collectionKey, modes, [collectionKey])
    let current = ns
    for (let i = 0; i < rest.length - 1; i++) {
      current = ensureNamespace(current, rest[i], modes, [...current.path, rest[i]])
    }
    const leaf: TokenLeaf = {
      kind: 'leaf',
      path: entry.path,
      value: entry.value as string | number | boolean | object,
      modeValues: entry.modeMap === true ? (entry.value as Record<string, string | number | boolean | object>) : undefined,
      provenance: entry.modeMap === true ? undefined : entry.provenance,
      modeProvenance: entry.modeProvenance,
      type: entry.type,
      id: {}
    }
    if (entry.modeMap === true) {
      current.modeLeaves.push(leaf)
    } else {
      current.children.push(leaf)
    }
  }

  // references to per-mode tokens promote single-value leaves: inside figma
  // such an alias resolves per mode, so the generated code must too
  const modeMapPaths = new Set<string>()
  for (const entry of entries) {
    if (entry.modeMap === true) modeMapPaths.add(entry.path.join('.'))
  }
  function refReachesModeMap(value: unknown, seen: Set<string>): boolean {
    if (typeof value !== 'string' || !isAliasValue(value)) return false
    const dotPath = value.slice(1, -1)
    if (seen.has(dotPath)) return false
    if (modeMapPaths.has(dotPath)) return true
    const node = resolveNode(tree, dotPath.split('.'))
    if (!isTreeToken(node)) return false
    return refReachesModeMap((node as TreeToken).$value, new Set([...seen, dotPath]))
  }
  for (const collection of [...collectionMap.values()]) {
    promoteRefs(collection, tree)
  }

  function promoteRefs(ns: NamespaceNode, _tree: Tree): void {
    for (const leaf of [...ns.children]) {
      if (leaf.kind === 'namespace') {
        promoteRefs(leaf, _tree)
      } else if (leaf.modeValues === undefined && refReachesModeMap(leaf.value, new Set())) {
        // promote: same alias per mode — refs resolve within the mode namespace
        const map: Record<string, string | number | boolean | object> = {}
        const prov: Record<string, NonNullable<TokenLeaf['provenance']>> = {}
        for (const mode of ns.modes) {
          map[mode] = leaf.value
          if (leaf.provenance !== undefined) prov[mode] = leaf.provenance
        }
        leaf.modeValues = map
        if (Object.keys(prov).length > 0) leaf.modeProvenance = prov
        ns.modeLeaves.push(leaf)
        ns.children.splice(ns.children.indexOf(leaf), 1)
      }
    }
  }

  // claim identifiers depth-first, in tree order
  const rootScope = createNameScope(warnings, ROOT)

  function claimName(scope: NameScope, raw: string, label: string): string {
    if (raw === '') {
      warnings.push(`${label}: name has no alphanumeric characters — emitted as "token"`)
      return scope.claim('token', label)
    }
    return scope.claim(raw, label)
  }

  function process(ns: NamespaceNode, scope: NameScope, ownName: string, parentIdentifier: string | null): void {
    ns.declared = claimName(scope, escapeKeyword(pascalName(ownName), keywords), ns.path.join('.'))
    ns.identifier = (parentIdentifier ?? ROOT) + '.' + ns.declared

    const childScope = createNameScope(warnings, ns.path.join('.'))
    for (const child of ns.children) {
      if (child.kind === 'namespace') {
        process(child, childScope, child.path[child.path.length - 1], ns.identifier)
      } else {
        const name = claimName(childScope, escapeKeyword(camelName(child.path[child.path.length - 1]), keywords), child.path.join('.'))
        child.id.single = `${ns.identifier}.${name}`
        register(child.path, child.id)
      }
    }

    const modesWithLeaves = ns.modes.filter(m => ns.modeLeaves.some(l => l.modeValues !== undefined && m in l.modeValues))
    for (const mode of modesWithLeaves) {
      const declared = claimName(childScope, escapeKeyword(pascalName(mode), keywords), `${ns.path.join('.')} (${mode})`)
      ns.modeDeclarations.push({ mode, declared })
      const modeScope = createNameScope(warnings, `${ns.path.join('.')} (${mode})`)
      const identifier = `${ns.identifier}.${declared}`
      for (const leaf of ns.modeLeaves) {
        const value = leaf.modeValues?.[mode]
        if (value === undefined) continue
        const name = claimName(modeScope, escapeKeyword(camelName(leaf.path[leaf.path.length - 1]), keywords), leaf.path.join('.'))
        ;(leaf.id.modes ??= new Map()).set(mode, `${identifier}.${name}`)
      }
    }
    for (const leaf of ns.modeLeaves) {
      if (leaf.id.modes !== undefined) register(leaf.path, leaf.id)
    }
  }

  for (const ns of collectionMap.values()) {
    process(ns, rootScope, ns.path[0], null)
  }

  return {
    collections: [...collectionMap.values()],
    lookup(path: string[]): LeafId | undefined {
      const key = path.join('.')
      return lookupExact.get(key) ?? lookupLower.get(key.toLowerCase())
    }
  }
}

/**
 * Resolves a `{dot.path}` reference to the identifier of the token it points
 * at. References to per-mode tokens resolve within the current mode; without
 * mode context, or when that mode has no value, the target's first rendered
 * mode is used with a warning.
 */
export function resolveRefId(
  structure: Structure,
  refPath: string,
  currentMode: string | null,
  warnings: string[],
  label: string
): string | undefined {
  const segments = refPath.split('.').filter(s => s.length > 0)
  const id = structure.lookup(segments)
  if (id === undefined) {
    warnings.push(`${label}: reference "{${refPath}}" does not resolve to a token — skipped`)
    return undefined
  }
  if (id.single !== undefined) return id.single
  const modes = id.modes ?? new Map<string, string>()
  if (currentMode !== null) {
    for (const [mode, identifier] of modes) {
      if (mode.toLowerCase() === currentMode.toLowerCase()) return identifier
    }
  }
  const fallback = modes.keys().next().value as string | undefined
  if (fallback === undefined) {
    warnings.push(`${label}: reference "{${refPath}}" has no rendered values — skipped`)
    return undefined
  }
  warnings.push(
    `${label}: reference "{${refPath}}" targets a per-mode token` +
    (currentMode !== null ? ` — no "${currentMode}" value` : '') +
    ` — using the "${fallback}" mode`
  )
  return modes.get(fallback)
}

/** whether a leaf renders as a computed property (formula or color op) */
export function isComputed(leaf: TokenLeaf): boolean {
  return leaf.provenance?.formula !== undefined || leaf.provenance?.colorOp !== undefined
}

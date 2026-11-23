import { camelName, createNameScope, escapeKeyword, pascalName, type NameScope } from './naming'
import { isAliasString } from '../tree'
import type { WalkEntry } from './walk'

/**
 * The code model the language emitters (SwiftUI, Kotlin) render from, built
 * from walked resolver entries: base entries nest into namespaces, and the
 * primary modifier's contexts become one namespace per context. Values are
 * baked (the construct resolved derivations; contexts resolved per input),
 * so there are no per-mode references to promote — identifiers are claimed
 * once, upfront, and references resolve through the flat semantic path.
 */

export interface CodeLeaf {
  kind: 'leaf'
  path: string[]
  value: string | number | boolean | object
  provenance?: {
    alpha?: number | string
    offset?: string | number
  }
  type: string
  id: { single: string }
}

export interface CodeNamespace {
  kind: 'namespace'
  path: string[]
  declared: string
  identifier: string
  children: CodeNode[]
}

export type CodeNode = CodeNamespace | CodeLeaf

export interface CodeModel {
  root: CodeNamespace
  lookup(flat: string[]): CodeLeaf | undefined
}

export function buildCodeModel(
  base: WalkEntry[],
  primary: { name: string; contexts: { name: string; entries: WalkEntry[] }[] },
  warnings: string[],
  keywords: Set<string>
): CodeModel {
  const root: CodeNamespace = { kind: 'namespace', path: [], declared: 'Tokens', identifier: 'Tokens', children: [] }
  const lookupByFlat = new Map<string, CodeLeaf>()

  function ensureNamespace(parent: CodeNamespace, segment: string, path: string[]): CodeNamespace {
    const existing = parent.children.find(
      (c): c is CodeNamespace => c.kind === 'namespace' && c.path[c.path.length - 1] === segment
    )
    if (existing) return existing
    const ns: CodeNamespace = { kind: 'namespace', path, declared: '', identifier: '', children: [] }
    parent.children.push(ns)
    return ns
  }

  function addLeaf(ns: CodeNamespace, entry: WalkEntry, register: boolean): void {
    const leaf: CodeLeaf = {
      kind: 'leaf',
      path: entry.path,
      value: entry.value as string | number | boolean | object,
      provenance: entry.provenance,
      type: entry.type,
      id: { single: '' }
    }
    ns.children.push(leaf)
    if (!register) return
    const key = entry.flat.join('.')
    const existing = lookupByFlat.get(key)
    if (existing !== undefined && existing !== leaf) {
      warnings.push(`${key}: duplicate flat path — the earlier token wins for alias resolution`)
      return
    }
    lookupByFlat.set(key, leaf)
  }

  // base entries nest by their presentation path; only base leaves
  // participate in alias resolution — context values are baked
  for (const entry of base) {
    let ns = root
    for (let i = 0; i < entry.path.length - 1; i++) {
      ns = ensureNamespace(ns, entry.path[i], entry.path.slice(0, i + 1))
    }
    addLeaf(ns, entry, true)
  }

  // the primary modifier nests modifier → context → tokens
  const modifierNs = ensureNamespace(root, pascal(primary.name), [primary.name])
  for (const context of primary.contexts) {
    const contextNs = ensureNamespace(modifierNs, pascal(context.name), [primary.name, context.name])
    for (const entry of context.entries) {
      let ns = contextNs
      // the first path segment repeats the modifier name — skip it
      for (let i = 1; i < entry.path.length - 1; i++) {
        ns = ensureNamespace(ns, entry.path[i], [...contextNs.path, entry.path[i]])
      }
      addLeaf(ns, entry, false)
    }
  }

  // claim identifiers depth-first, in insertion order
  const rootScope = createNameScope(warnings, 'Tokens')
  claim(root, rootScope, null, keywords, warnings)
  return {
    root,
    lookup(flat: string[]): CodeLeaf | undefined {
      return lookupByFlat.get(flat.join('.'))
    }
  }
}

function pascal(name: string): string {
  return name.split(/[-_.]/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')
}

function claim(ns: CodeNamespace, scope: NameScope, parentIdentifier: string | null, keywords: Set<string>, warnings: string[]): void {
  if (ns !== null && ns.path.length > 0) {
    const ownName = ns.path[ns.path.length - 1]
    ns.declared = scope.claim(escapeKeyword(pascalName(ownName), keywords), ns.path.join('.'))
    ns.identifier = (parentIdentifier ?? 'Tokens') + '.' + ns.declared
  }
  const childScope = createNameScope(warnings, ns.path.join('.') || 'Tokens')
  for (const child of ns.children) {
    if (child.kind === 'namespace') {
      claim(child, childScope, ns.identifier || null, keywords, warnings)
    } else {
      const name = childScope.claim(
        escapeKeyword(camelName(child.path[child.path.length - 1]), keywords),
        child.path.join('.')
      )
      child.id.single = (ns.identifier || 'Tokens') + '.' + name
    }
  }
}

/**
 * Resolves a `{dot.path}` reference to the identifier of the token it points
 * at. Only base tokens carry references — context values are baked.
 */
export function resolveRefId(
  structure: CodeModel,
  refPath: string,
  warnings: string[],
  label: string
): string | undefined {
  const segments = refPath.split('.').filter(s => s.length > 0)
  const leaf = structure.lookup(segments)
  if (leaf === undefined) {
    warnings.push(`${label}: reference "{${refPath}}" does not resolve to a token — skipped`)
    return undefined
  }
  return leaf.id.single
}

/** whether a leaf renders as a computed property — reserved for future provenance */
export function isComputed(_leaf: CodeLeaf): boolean {
  return false
}

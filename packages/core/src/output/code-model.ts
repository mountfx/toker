import { camelName, createNameScope, escapeKeyword, mergeName, pascalName, type NameScope } from './naming.ts'
import { parseAlias } from '../token.ts'
import type { AxisEntries, WalkEntry } from './walk.ts'

/**
 * The code model the language emitters (SwiftUI, Kotlin) render from, built
 * from walked resolver entries. Every axis nests modifier → context → tokens;
 * earlier axes additionally keep their flat default-context leaves (the
 * per-input defaults other layers reference). Identifiers are claimed once,
 * upfront. References resolve through the flat semantic path — base leaves
 * under their bare path, context leaves under their axis combination (a
 * reference from within a combination resolves to that combination's token
 * first, mirroring the resolver's per-input shadowing).
 */

export interface CodeLeaf {
  kind: 'leaf'
  path: string[]
  /** the flat semantic path — what `{dot.path}` aliases reference */
  flat: string
  value: string | number | boolean | object
  type: string
  /** this leaf's axis combination — context leaves only */
  axisContext?: Record<string, string>
  /** the axes this leaf's resolved value depends on (cross-axis references) */
  dependsOn?: string[]
  /** the axis whose selection resolves this leaf's cross-axis reference */
  resolvesThrough?: string
  /** this step's integer multiple of its scale group's base (§4.3) */
  scaleStep?: { factor: number; base: string }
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
  /** context leaves across axes, later axes shadowing earlier ones */
  lookupInCombination(from: Record<string, string>, flat: string[]): CodeLeaf | undefined
}

export function buildCodeModel(
  base: WalkEntry[],
  axes: AxisEntries[],
  warnings: string[],
  keywords: Set<string>
): CodeModel {
  const root: CodeNamespace = { kind: 'namespace', path: [], declared: 'Tokens', identifier: 'Tokens', children: [] }
  const lookupByFlat = new Map<string, CodeLeaf>()
  const lookupByContext = new Map<string, CodeLeaf>()
  const axisOrder = axes.map(a => a.name)
  const axisDefaults: Record<string, string> = Object.fromEntries(axes.map(a => [a.name, a.default]))

  function ensureNamespace(parent: CodeNamespace, segment: string, path: string[]): CodeNamespace {
    const existing = parent.children.find(
      (c): c is CodeNamespace => c.kind === 'namespace' && c.path[c.path.length - 1] === segment
    )
    if (existing) return existing
    const ns: CodeNamespace = { kind: 'namespace', path, declared: '', identifier: '', children: [] }
    parent.children.push(ns)
    return ns
  }

  function register(leaf: CodeLeaf, flat: string, own: { axis: string; context: string } | undefined): void {
    const key = own === undefined ? flat : `context:${own.axis}=${own.context}|${flat}`
    const existing = lookupByFlat.get(key)
    if (existing !== undefined && existing !== leaf) {
      warnings.push(`${key}: duplicate flat path — the earlier token wins for alias resolution`)
      return
    }
    lookupByFlat.set(key, leaf)
    if (own !== undefined) {
      // indexed under the leaf's OWN axis|context — combination lookups walk
      // the axes of the requester's combination, later axes shadowing earlier
      lookupByContext.set(`${own.axis}|${own.context}|${flat}`, leaf)
    }
  }

  function addLeaf(ns: CodeNamespace, entry: WalkEntry, flat: string, own?: { axis: string; context: string }, combination?: Record<string, string>): void {
    const leaf: CodeLeaf = {
      kind: 'leaf',
      path: entry.path,
      flat,
      value: entry.value as string | number | boolean | object,
      type: entry.type,
      ...(entry.dependsOn !== undefined ? { dependsOn: entry.dependsOn } : {}),
      ...(entry.resolvesThrough !== undefined ? { resolvesThrough: entry.resolvesThrough } : {}),
      ...(entry.scaleStep !== undefined ? { scaleStep: entry.scaleStep } : {}),
      ...(combination !== undefined ? { axisContext: combination } : {}),
      id: { single: '' }
    }
    ns.children.push(leaf)
    register(leaf, flat, own)
  }

  /** the full axis combination for a leaf of the given axis/context */
  function combination(axisName: string, contextName: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const axis of axes) out[axis.name] = axis.default
    out[axisName] = contextName
    return out
  }

  /** nests an entry under modifier → context, skipping the modifier path segment */
  function placeInSubtree(entry: WalkEntry, axis: AxisEntries, contextName: string, combination: Record<string, string>): void {
    // the modifier segment must match the flat placement's stored segment
    // (the walk prefixes entries with the Pascal modifier name); the declared
    // forms come from claim()
    const modifierSegment = pascalName(axis.name)
    const modifierNs = ensureNamespace(root, modifierSegment, [modifierSegment])
    const contextNs = ensureNamespace(modifierNs, contextName, [modifierSegment, contextName])
    let ns = contextNs
    if (entry.flat.join('.').endsWith('.$root')) {
      // the scale group's base nests inside the group's namespace as `root` (§4.3)
      for (let i = 1; i < entry.path.length; i++) {
        ns = ensureNamespace(ns, entry.path[i], [...contextNs.path, entry.path[i]])
      }
      addLeaf(ns, { ...entry, path: [...entry.path.slice(1), 'root'] }, entry.flat.join('.'), { axis: axis.name, context: contextName }, combination)
      return
    }
    for (let i = 1; i < entry.path.length - 1; i++) {
      ns = ensureNamespace(ns, entry.path[i], [...contextNs.path, entry.path[i]])
    }
    addLeaf(ns, entry, entry.flat.join('.'), { axis: axis.name, context: contextName }, combination)
  }

  // pass 1 — the flat layer: sets, plus earlier axes' default-context
  // entries (their per-input default form). The last axis's default entries
  // live only in its default subtree (today's shape for the primary axis).
  for (const entry of base) {
    const axis = entry.contextOf !== undefined ? axes.find(a => a.name === entry.contextOf) : undefined
    if (axis === undefined || axis.name === axes[axes.length - 1]?.name) {
      if (axis === undefined) {
        if (entry.flat.join('.').endsWith('.$root')) {
          // a scale group's base nests INSIDE the group's namespace as `root`
          // (§4.3) — mirroring the document structure, figma's group-path
          // variable and CSS's `--spacing`; the walk's presentation path (the
          // group's own) transforms here, at the code boundary
          let ns = root
          for (let i = 0; i < entry.path.length; i++) {
            ns = ensureNamespace(ns, entry.path[i], entry.path.slice(0, i + 1))
          }
          addLeaf(ns, { ...entry, path: [...entry.path, 'root'] }, entry.flat.join('.'))
        } else {
          let ns = root
          for (let i = 0; i < entry.path.length - 1; i++) {
            ns = ensureNamespace(ns, entry.path[i], entry.path.slice(0, i + 1))
          }
          addLeaf(ns, entry, entry.flat.join('.'))
        }
      }
      continue
    }
    let ns = root
    for (let i = 0; i < entry.path.length - 1; i++) {
      ns = ensureNamespace(ns, entry.path[i], entry.path.slice(0, i + 1))
    }
    addLeaf(ns, entry, entry.flat.join('.'))
  }

  // pass 2 — per axis, in resolutionOrder: the default-context subtree (from
  // the base entries of that axis), then every non-default context's subtree
  for (const axis of axes) {
    for (const entry of base) {
      if (entry.contextOf === axis.name) {
        placeInSubtree(entry, axis, axis.default, combination(axis.name, axis.default))
      }
    }
    for (const mode of axis.modes) {
      if (mode === axis.default) continue
      for (const entry of axis.byContext[mode] ?? []) {
        placeInSubtree(entry, axis, mode, combination(axis.name, mode))
      }
    }
  }

  // the digit-merge: a namespace containing a digit-leading child dissolves —
  // every member re-parents one level up as camel(group)+camel(child), the
  // group's `$root` base as the bare group name. The number stops being an
  // identifier problem by becoming a suffix of a real word (Material's
  // primary40, tailwind's --spacing-4): Tokens.Color.Pink._50 →
  // Tokens.Color.pink50, Tokens.Layout.Spacing.root → Tokens.Layout.spacing.
  // Bottom-up, recursive; the root never dissolves (no parent segment to
  // merge into — digit-leading names there warn, never silently break).
  const digitLeading = (s: string): boolean => /^\d/.test(s)
  const lastSegment = (n: CodeNode): string => n.path[n.path.length - 1]
  const repath = (ns: CodeNamespace, prefix: string[]): void => {
    ns.path = prefix
    for (const child of ns.children) {
      if (child.kind === 'namespace') repath(child, [...prefix, lastSegment(child)])
      else child.path = [...prefix, lastSegment(child)]
    }
  }
  const dissolve = (parent: CodeNamespace | null, ns: CodeNamespace): void => {
    for (const child of [...ns.children]) {
      if (child.kind === 'namespace') dissolve(ns, child)
    }
    if (parent === null) {
      for (const child of ns.children) {
        if (digitLeading(lastSegment(child))) {
          warnings.push(`${lastSegment(child)}: digit-leading name at the root cannot merge into a parent segment — emitted verbatim`)
        }
      }
      return
    }
    const nsName = ns.path[ns.path.length - 1]
    // a digit-leading child-NAMESPACE merges on its own: it keeps its
    // subtree, only its name needed the parent's prefix (Color.3d →
    // Tokens.color3d)
    for (const child of [...ns.children]) {
      if (child.kind === 'namespace' && digitLeading(lastSegment(child))) {
        repath(child, [...parent.path, mergeName(nsName, lastSegment(child))])
        parent.children.splice(parent.children.indexOf(ns) + 1, 0, child)
        ns.children.splice(ns.children.indexOf(child), 1)
      }
    }
    // digit-leading LEAF children dissolve the whole group uniformly — a
    // scale whose steps split between nested and flat would be incoherent
    if (ns.children.some(c => c.kind === 'leaf' && digitLeading(lastSegment(c)))) {
      const index = parent.children.indexOf(ns)
      const moved: CodeNode[] = []
      for (const child of ns.children) {
        const isBase = child.kind === 'leaf' && child.flat.endsWith('.$root')
        const merged = isBase ? camelName(nsName) : mergeName(nsName, lastSegment(child))
        if (child.kind === 'leaf') child.path = [...parent.path, merged]
        else repath(child, [...parent.path, merged])
        moved.push(child)
      }
      parent.children.splice(index, 1, ...moved)
    }
  }
  dissolve(null, root)

  // a scale group's base must precede everything that reads it — kotlin's
  // object initialization is order-sensitive (an initializer reading a
  // later-declared property yields zero, never an error); walk order follows
  // the document, which may place the base after its steps (a figma
  // round-trip can). Every base in the namespace is hoisted before its first
  // reader: a derived step (scaleStep) or an alias to the base itself.
  const hoistScaleBase = (ns: CodeNamespace): void => {
    for (const base of ns.children.filter((c): c is CodeLeaf => c.kind === 'leaf' && c.flat.endsWith('.$root'))) {
      const readsBase = (c: CodeNode): boolean =>
        c.kind === 'leaf' && (c.scaleStep?.base === base.flat || (typeof c.value === 'string' && parseAlias(c.value) === base.flat))
      const baseIndex = ns.children.indexOf(base)
      const firstReader = ns.children.findIndex(readsBase)
      if (firstReader !== -1 && firstReader < baseIndex) {
        ns.children.splice(baseIndex, 1)
        ns.children.splice(firstReader, 0, base)
      }
    }
    for (const child of ns.children) {
      if (child.kind === 'namespace') hoistScaleBase(child)
    }
  }
  hoistScaleBase(root)

  // claim identifiers depth-first, in insertion order
  const rootScope = createNameScope(warnings, 'Tokens')
  claim(root, rootScope, null, keywords, warnings)
  return {
    root,
    lookup(flat: string[]): CodeLeaf | undefined {
      return lookupByFlat.get(flat.join('.'))
    },
    lookupInCombination(from: Record<string, string>, flat: string[]): CodeLeaf | undefined {
      // later axes shadow earlier ones (resolutionOrder wins per input);
      // axes absent from `from` resolve at their declared default
      for (let i = axisOrder.length - 1; i >= 0; i--) {
        const context = from[axisOrder[i]] ?? axisDefaults[axisOrder[i]]
        const leaf = lookupByContext.get(`${axisOrder[i]}|${context}|${flat.join('.')}`)
        if (leaf !== undefined) return leaf
      }
      return undefined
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
 * at. A reference from within an axis combination resolves to that
 * combination's token first (contexts shadow the base, as the resolver's
 * per-input flat structure does), then to the base.
 */
export function resolveRefId(
  structure: CodeModel,
  refPath: string,
  warnings: string[],
  label: string,
  from?: Record<string, string>
): string | undefined {
  const segments = refPath.split('.').filter(s => s.length > 0)
  if (from !== undefined) {
    const contextual = structure.lookupInCombination(from, segments)
    if (contextual !== undefined) return contextual.id.single
  }
  const leaf = structure.lookup(segments)
  if (leaf === undefined) {
    warnings.push(`${label}: reference "{${refPath}}" does not resolve to a token — skipped`)
    return undefined
  }
  return leaf.id.single
}

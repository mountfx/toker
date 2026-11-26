import { isTokenNode, isAliasString, isColorAliasValue, isPointerRefValue, colorRefSegments, tokenRefSegments, SCALE_ROLES, type ColorAliasValue, type TokenValue } from '../token.ts'
import { isColorValue, type Color } from '../color.ts'
import { remToPx } from '../units.ts'
import { resolve, expandSources, type ResolverDocument, type TokenSource } from '../resolver-doc.ts'
import { modifierNamespace } from './naming.ts'

export interface WalkEntry {
  /** presentation path — how targets nest the token (namespaces, selectors) */
  path: string[]
  /** the token's flat semantic path — what `{dot.path}` aliases reference */
  flat: string[]
  type: string
  /** a single value — per-context values live in the axes */
  value: TokenValue
  /** the owning modifier's name (undefined for set entries) */
  contextOf?: string
  /** the axes this token's resolved value depends on, resolutionOrder-sorted —
   *  the signature of an axis-parameterized reference */
  dependsOn?: string[]
  /** the axis whose selection resolves this token's cross-axis reference */
  resolvesThrough?: string
  /** the declared scale role of this token's group (profile `scales`, §1.1) */
  scale?: string
  /** this step's exact integer multiple of its scale group's `$root` base —
   *  set only for direct numeric steps of a declared scale whose base exists
   *  and whose value is exactly N × base (N ≥ 1). The gate for base-relative
   *  rendering: expression form natively, collapse in tailwind's terms.
   *  Alias steps carry no factor — they already render as live references. */
  scaleStep?: { factor: number; base: string }
}

export interface AxisEntries {
  name: string
  /** the declared default context (falls back to the first declared) */
  default: string
  /** every context name, in document order */
  modes: string[]
  /** entries per NON-default context — the switchable overrides */
  byContext: Record<string, WalkEntry[]>
}

export interface WalkResult {
  /** sets, plus every modifier's default context, in resolutionOrder — the global layer */
  base: WalkEntry[]
  /** one per modifier, in resolutionOrder — non-default contexts are the switchable layers */
  axes: AxisEntries[]
  /** the axis-dependency analysis — the winner semantics the emitters render */
  analysis: Analysis
  warnings: string[]
}

const KEY_SEP = '\u0000'

/** the declared scale roles (§1.1) — the closed vocabulary lives in token.ts */
export { SCALE_ROLES } from '../token.ts'

/**
 * Reads the profile's `scales` declaration: set-qualified dotted group paths
 * (`layout.spacing`) → scale roles. Paths whose set is not declared in this
 * document are skipped with a warning — the construct validates schemas;
 * round-tripped documents may legitimately carry scales for sets that were
 * renamed or removed.
 */
function readScales(doc: ResolverDocument, setNames: string[], modifierNames: string[], warnings: string[]): Map<string, string> {
  const out = new Map<string, string>()
  const profile = (doc.$extensions as Record<string, Record<string, unknown>> | undefined)?.['dev.toker'] as
    | { scales?: Record<string, unknown> }
    | undefined
  const scales = profile?.scales
  if (scales === undefined || typeof scales !== 'object') return out
  const declared = new Set([...setNames, ...modifierNames])
  for (const [path, role] of Object.entries(scales)) {
    if (typeof role !== 'string' || !(SCALE_ROLES as readonly string[]).includes(role)) {
      warnings.push(`scales.${path}: unknown scale role ${JSON.stringify(role)} — ignored`)
      continue
    }
    const dot = path.indexOf('.')
    const qualifier = dot === -1 ? path : path.slice(0, dot)
    if (!declared.has(qualifier)) {
      warnings.push(`scales.${path}: "${qualifier}" is not a declared set or modifier — ignored`)
      continue
    }
    out.set(`${qualifier}|${dot === -1 ? '' : path.slice(dot + 1)}`, role)
  }
  return out
}

/** the scale role for a token in the given set, by its flat path */
function scaleFor(scales: Map<string, string>, set: string, flat: string): string | undefined {
  for (const [key, role] of scales) {
    const sep = key.indexOf('|')
    const keySet = key.slice(0, sep)
    const keyPath = key.slice(sep + 1)
    if (keySet !== set) continue
    if (flat === keyPath || flat.startsWith(`${keyPath}.`)) return role
  }
  return undefined
}

/**
 * Attaches `scaleStep` to the numeric steps of declared scales: the exact
 * integer multiple of the group's `$root` base. This is the base-relative
 * rendering gate (§4.3) — the same two gates as the tailwind collapse
 * (§4.2): the declaration selects the idiom, the value analysis decides
 * what is actually arithmetic. Divergent steps (a designer's off-pattern
 * edit) and fractional factors (radius × 0.6) carry no factor and render
 * as literals — totality is never traded for idiom. Alias steps carry no
 * factor either: they already render as live references.
 */
function factorScales(partitions: WalkEntry[][], scales: Map<string, string>): void {
  const pxOf = (value: TokenValue): number | undefined => {
    if (typeof value === 'number') return value
    if (typeof value === 'object' && value !== null && 'unit' in value) {
      const v = value as { value: number; unit: string }
      return v.unit === 'rem' ? remToPx(v.value) : v.value
    }
    return undefined
  }
  for (const entries of partitions) {
    const byFlat = new Map(entries.map(e => [e.flat.join('.'), e]))
    for (const [key] of scales) {
      const path = key.slice(key.indexOf('|') + 1)
      if (path === '') continue // set-level declaration — no group, no base
      const baseFlat = `${path}.$root`
      const base = byFlat.get(baseFlat)
      if (base === undefined) continue
      // the base may itself alias another token (`$root: {grid.unit}`) —
      // one level of chase keeps such scales factorable
      let basePx = pxOf(base.value)
      if (basePx === undefined && typeof base.value === 'string' && isAliasString(base.value)) {
        const target = byFlat.get(base.value.slice(1, -1))
        if (target !== undefined) basePx = pxOf(target.value)
      }
      if (basePx === undefined || basePx === 0) continue
      for (const [flat, entry] of byFlat) {
        if (!flat.startsWith(`${path}.`) || flat === baseFlat) continue
        if (flat.slice(path.length + 1).includes('.')) continue // nested subgroup — direct steps only
        const px = pxOf(entry.value)
        if (px === undefined) continue
        const factor = px / basePx
        if (!Number.isInteger(factor) || factor < 1) continue
        entry.scaleStep = { factor, base: baseFlat }
      }
    }
  }
}

export function walkResolver(
  doc: ResolverDocument,
  options: { bake?: boolean } = {}
): WalkResult {
  const warnings: string[] = []
  const sets = doc.sets ?? {}
  const modifiers = doc.modifiers ?? {}
  const order = doc.resolutionOrder.map(r => r.$ref)

  const setNames = order.filter(ref => ref.startsWith('#/sets/')).map(ref => ref.slice('#/sets/'.length))
  const modifierNames = order.filter(ref => ref.startsWith('#/modifiers/')).map(ref => ref.slice('#/modifiers/'.length))

  // the declared default per modifier (falls back to the first context)
  const defaultInput: Record<string, string> = {}
  for (const name of modifierNames) {
    const modifier = modifiers[name]
    if (!modifier) {
      warnings.push(`resolution order references unknown modifier "${name}"`)
      continue
    }
    defaultInput[name] = modifier.default ?? Object.keys(modifier.contexts)[0]
  }

  const analysis = analyzeAxisDependencies(doc, setNames, modifierNames, modifiers, defaultInput, warnings)

  // the values set entries and axis defaults bake against
  const defaultBaked = resolve(doc, defaultInput)
  warnings.push(...defaultBaked.warnings.map(w => `default: ${w}`))

  // the flat paths of the base layer — sets plus every modifier's default
  // context. Aliases into this set stay references in every target.
  const baseFlatPaths = new Set<string>()
  for (const setName of setNames) {
    const set = sets[setName]
    if (!set) continue
    for (const source of expandSources(set.sources, doc, warnings, new Set([`#/sets/${setName}`]))) {
      collectPaths(source as Record<string, unknown>, [], baseFlatPaths)
    }
  }
  for (const name of modifierNames) {
    const modifier = modifiers[name]
    const defaultSources = expandSources(modifier.contexts[defaultInput[name]] ?? [], doc, warnings, new Set([`#/modifiers/${name}`]))
    for (const source of defaultSources) {
      collectPaths(source as Record<string, unknown>, [], baseFlatPaths)
    }
  }

  const base: WalkEntry[] = []
  const axes: AxisEntries[] = []

  // sets — the axis-independent layer
  const scales = readScales(doc, setNames, modifierNames, warnings)

  for (const setName of setNames) {
    const set = sets[setName]
    if (!set) {
      warnings.push(`resolution order references unknown set "${setName}"`)
      continue
    }
    for (const source of expandSources(set.sources, doc, warnings, new Set([`#/sets/${setName}`]))) {
      walkGroup(
        source as Record<string, unknown>,
        [], [], undefined, '',
        { entries: base, warnings, resolve: defaultBaked.tokens, baseFlatPaths, codeTargets: options.bake === true, analysis, owner: '', context: '', set: setName, scales },
        'set'
      )
    }
  }

  // every modifier: its default context joins the base layer (the global
  // definitions), every non-default context becomes a switchable override
  for (const name of modifierNames) {
    const modifier = modifiers[name]
    const contextNames = Object.keys(modifier.contexts)
    const axisDefault = defaultInput[name]
    const byContext: Record<string, WalkEntry[]> = {}
    for (const contextName of contextNames) {
      const input = { ...defaultInput, [name]: contextName }
      const { tokens, warnings: resolveWarnings } = resolve(doc, input)
      warnings.push(...resolveWarnings.map(w => `${name}/${contextName}: ${w}`))
      // this context's own flat paths — same-context aliases are references
      const contextFlatPaths = new Set<string>()
      const expanded = expandSources(modifier.contexts[contextName], doc, warnings, new Set([`#/modifiers/${name}`]))
      for (const source of expanded) {
        collectPaths(source as Record<string, unknown>, [], contextFlatPaths)
      }
      const entries: WalkEntry[] = []
      for (const source of expanded) {
        walkGroup(
          source as Record<string, unknown>,
          [modifierNamespace(name)], [], name, contextName,
          { entries, warnings, resolve: tokens, baseFlatPaths, codeTargets: options.bake === true, contextFlatPaths, analysis, owner: name, context: contextName, set: name, scales },
          'context'
        )
      }
      if (contextName === axisDefault) {
        base.push(...entries)
      } else {
        byContext[contextName] = entries
      }
    }
    axes.push({ name, default: axisDefault, modes: contextNames, byContext })
  }

  // the scale factoring — per partition (the base layer, then each axis
  // context), so a context's steps factor against that context's own base
  factorScales([base, ...axes.flatMap(a => Object.values(a.byContext))], scales)

  return { base, axes, analysis, warnings }
}

/**
 * The axis-dependency analysis: for every alias-bearing token, which axes
 * its resolved value transitively depends on, and through which axis the
 * reference resolves. The winner of a reference is the last item in
 * `resolutionOrder` whose selected context defines the target — the exact
 * semantics of the per-input flatten (§6) — so the analysis reconstructs
 * the resolution order rather than approximating it. Own-axis references
 * don't count (a context's token is static within its axis); set-layer
 * references don't either. Shadowed paths (defined by several axes) warn —
 * the later axis owns the value and earlier axes' overrides cannot reach it.
 */
export interface Analysis {
  setPaths: Set<string>
  /** key `${m}|${c}|${flat}` → signature axes (resolutionOrder-sorted) */
  deps: Map<string, string[]>
  /** key `${m}|${c}|${flat}` → the axis whose selection resolves it ('' = the set layer) */
  via: Map<string, string>
  /** per edge: key → target flat → the axis whose selection resolves THAT reference
   *  (a composed value's component and alpha can resolve through different axes) */
  edgeVia: Map<string, Map<string, string>>
  /** the winner for a reference to `target` from within (modifier, context) */
  winner(modifier: string, context: string, target: string): string | undefined
}

function analyzeAxisDependencies(
  doc: ResolverDocument,
  setNames: string[],
  modifierNames: string[],
  modifiers: Record<string, { contexts: Record<string, unknown[]> }>,
  defaultInput: Record<string, string>,
  warnings: string[]
): Analysis {
  const setPaths = new Set<string>()
  // per-set definitions — the winner scan walks resolutionOrder items, and
  // sets sit among the modifiers there
  const setDefs = new Map<string, Set<string>>()
  for (const setName of setNames) {
    const set = doc.sets?.[setName]
    if (!set) continue
    const paths = new Set<string>()
    for (const source of expandSources(set.sources, doc, warnings, new Set([`#/sets/${setName}`]))) {
      collectPaths(source as Record<string, unknown>, [], paths)
    }
    for (const path of paths) setPaths.add(path)
    setDefs.set(setName, paths)
  }

  // per modifier per context definitions
  const defs = new Map<string, Map<string, Set<string>>>()
  // alias edges: `${m}|${c}|${flat}` → referenced flat paths
  const edges = new Map<string, Set<string>>()

  const scan = (node: Record<string, unknown>, prefix: string[], modifier: string, context: string): void => {
    for (const [key, child] of Object.entries(node)) {
      // $root is a reserved token name (format §6.2)
      if (key.startsWith('$') && key !== '$root') continue
      const flat = [...prefix, key].join('.')
      if (isTokenNode(child)) {
        const refs: string[] = []
        const value = child.$value
        if (typeof value === 'string' && isAliasString(value)) {
          refs.push(value.slice(1, -1))
        } else if (isColorAliasValue(value)) {
          const segments = colorRefSegments(value.components.$ref)
          if (segments) refs.push(segments.join('.'))
          if (isPointerRefValue(value.alpha)) {
            const alpha = tokenRefSegments(value.alpha.$ref)
            if (alpha) refs.push(alpha.join('.'))
          }
        }
        if (refs.length > 0) {
          const nodeKey = `${modifier}|${context}|${flat}`
          const targets = edges.get(nodeKey) ?? new Set<string>()
          for (const ref of refs) targets.add(ref)
          edges.set(nodeKey, targets)
        }
        continue
      }
      if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
        scan(child as Record<string, unknown>, [...prefix, key], modifier, context)
      }
    }
  }

  for (const setName of setNames) {
    const set = doc.sets?.[setName]
    if (!set) continue
    for (const source of expandSources(set.sources, doc, warnings, new Set([`#/sets/${setName}`]))) {
      scan(source as Record<string, unknown>, [], '', '')
    }
  }
  for (const name of modifierNames) {
    const modifier = modifiers[name]
    for (const [context, sources] of Object.entries(modifier.contexts ?? {})) {
      for (const source of expandSources((sources ?? []) as TokenSource[], doc, warnings, new Set([`#/modifiers/${name}`]))) {
        let contextDefs = defs.get(name)
        if (contextDefs === undefined) {
          contextDefs = new Map<string, Set<string>>()
          defs.set(name, contextDefs)
        }
        const paths = contextDefs.get(context) ?? new Set<string>()
        collectPaths(source as Record<string, unknown>, [], paths)
        contextDefs.set(context, paths)
        scan(source as Record<string, unknown>, [], name, context)
      }
    }
  }

  // the winner of a reference to P from within (modifier, context): the last
  // resolutionOrder item whose selected context defines P
  const order = doc.resolutionOrder.map(r => r.$ref)
  const winner = (modifier: string, context: string, target: string): string | undefined => {
    for (let i = order.length - 1; i >= 0; i--) {
      const ref = order[i]
      if (ref.startsWith('#/sets/')) {
        if (setDefs.get(ref.slice('#/sets/'.length))?.has(target)) return ''
      } else {
        const axis = ref.slice('#/modifiers/'.length)
        const selected = axis === modifier ? context : defaultInput[axis]
        if (defs.get(axis)?.get(selected)?.has(target)) return axis
      }
    }
    return undefined
  }

  // fixpoint over every alias-bearing node
  const deps = new Map<string, string[]>()
  const via = new Map<string, string>()
  const edgeVia = new Map<string, Map<string, string>>()
  const axisIndex = new Map(modifierNames.map((n, i) => [n, i]))
  const sortByOrder = (axes: Set<string>): string[] =>
    [...axes].sort((a, b) => (axisIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (axisIndex.get(b) ?? Number.MAX_SAFE_INTEGER))
  for (let round = 0; round < 24; round++) {
    let changed = false
    for (const [key, targets] of edges) {
      const sep1 = key.indexOf('|')
      const sep2 = key.indexOf('|', sep1 + 1)
      const modifier = key.slice(0, sep1)
      const context = key.slice(sep1 + 1, sep2)
      const next = new Set(deps.get(key) ?? [])
      for (const target of targets) {
        const through = winner(modifier, context, target)
        if (through === undefined) continue
        if (via.get(key) !== through) {
          via.set(key, through)
          changed = true
        }
        const perEdge = edgeVia.get(key) ?? new Map<string, string>()
        perEdge.set(target, through)
        edgeVia.set(key, perEdge)
        // the winner's own node carries the chain forward
        const winnerContext = through === modifier ? context : through === '' ? '' : defaultInput[through]
        const winnerKey = `${through}|${winnerContext}|${target}`
        if (through !== modifier && through !== '') next.add(through)
        for (const dep of deps.get(winnerKey) ?? []) {
          if (dep !== modifier) next.add(dep)
        }
      }
      const sorted = sortByOrder(next)
      const previous = deps.get(key)
      if (previous === undefined || previous.join('¦') !== sorted.join('¦')) {
        deps.set(key, sorted)
        changed = true
      }
    }
    if (!changed) break
  }

  // shadowed paths — defined by several axes; the later axis owns the value
  const shadowed = new Map<string, Set<string>>()
  for (const [name, contextDefs] of defs) {
    for (const paths of contextDefs.values()) {
      for (const path of paths) {
        const set = shadowed.get(path) ?? new Set<string>()
        set.add(name)
        shadowed.set(path, set)
      }
    }
  }
  for (const [path, modifiers0] of shadowed) {
    if (modifiers0.size > 1) {
      warnings.push(`flat path "${path}" is defined by modifiers ${[...modifiers0].join(', ')} — the later axis owns the resolved value; the earlier axes' overrides of this path are shadowed`)
    }
  }

  return {
    setPaths,
    deps,
    via,
    edgeVia,
    // shorthand — the property holds the winner closure (no shadowing)
    winner
  }
}

/** collects the flat paths of every token in a source group */
function collectPaths(node: Record<string, unknown>, prefix: string[], into: Set<string>): void {  for (const [key, child] of Object.entries(node)) {
    // $root is a reserved token name (format §6.2) — its flat path includes it
    if (key.startsWith('$') && key !== '$root') continue
    const path = [...prefix, key]
    if (isTokenNode(child)) {
      into.add(path.join('.'))
      continue
    }
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
      collectPaths(child as Record<string, unknown>, path, into)
    }
  }
}

interface WalkCtx {
  entries: WalkEntry[]
  warnings: string[]
  /** the flat structure values are resolved against (baking, composed colors) */
  resolve: Record<string, unknown>
  baseFlatPaths: Set<string>
  codeTargets: boolean
  /** the walking context's own flat paths — same-context aliases are references */
  contextFlatPaths?: Set<string>
  /** the axis-dependency analysis */
  analysis: Analysis
  /** the owning modifier ('' for sets) */
  owner: string
  /** the walking context's name ('' for sets) */
  context: string
  /** the owning set's name */
  set: string
  /** the declared scale roles */
  scales: Map<string, string>
}

/**
 * Walks a token group into entries. An alias into the base structure — or
 * into the same context — stays a live reference; everything else bakes.
 * A composed §7.3 color keeps its reference (with a resolved numeric alpha)
 * when its color is reachable, and bakes to a concrete color otherwise.
 * Unresolvable values warn and are kept as-is — never silently dropped.
 */
function walkGroup(
  group: Record<string, unknown>,
  prefix: string[],
  flatPrefix: string[],
  contextOf: string | undefined,
  contextName: string,
  ctx: WalkCtx,
  origin: 'set' | 'context'
): void {
  for (const [key, child] of Object.entries(group)) {
    // $root is a reserved TOKEN name (format §6.2) — the group's base value;
    // its presentation path is the group's own path, its flat path keeps the
    // $root segment (that is what aliases reference)
    if (key.startsWith('$') && key !== '$root') continue
    const isRootToken = key === '$root'
    if (isRootToken && prefix.length === 0) {
      ctx.warnings.push(`${ctx.set}: $root at the set root has no group path — skipped`)
      continue
    }
    const path = isRootToken ? [...prefix] : [...prefix, key]
    const flat = [...flatPrefix, key]
    const label = flat.join('.')
    if (isTokenNode(child)) {
      const raw = child.$value
      let value: TokenValue = raw as TokenValue
      if (typeof raw === 'string' && isAliasString(raw)) {
        const aliasPath = raw.slice(1, -1).split('.')
        const inBase = ctx.baseFlatPaths.has(aliasPath.join('.'))
        const inContext = ctx.contextFlatPaths?.has(aliasPath.join('.')) ?? false
        const keepReference = ctx.codeTargets ? inBase || inContext : origin === 'set' || inBase || inContext
        if (!keepReference) {
          const resolved = lookupFlat(ctx.resolve, aliasPath)
          if (resolved === undefined) {
            ctx.warnings.push(`${label}: alias "${raw}" does not resolve in the baked structure — kept as reference`)
          } else {
            value = resolved as TokenValue
          }
        }
      }
      // a composed §7.3 color (aliased components + alpha) keeps its
      // reference when the referenced color is reachable — only the alpha
      // resolves to a number — and bakes to a concrete color otherwise
      if (isColorAliasValue(value)) {
        const segments = colorRefSegments(value.components.$ref)
        const reachable = segments !== undefined &&
          (ctx.baseFlatPaths.has(segments.join('.')) || (ctx.contextFlatPaths?.has(segments.join('.')) ?? false))
        if (reachable) {
          value = withNumericAlpha(value, ctx.resolve, ctx.warnings, label) ?? value
        } else {
          const resolved = resolveComposed(value, ctx.resolve, ctx.warnings, label)
          if (resolved !== undefined) value = resolved
        }
      }
      const nodeKey = `${ctx.owner}|${ctx.context}|${flat.join('.')}`
      const deps = ctx.analysis.deps.get(nodeKey)
      let resolvesThrough: string | undefined
      if (typeof raw === 'string' && isAliasString(raw)) {
        resolvesThrough = ctx.analysis.edgeVia.get(nodeKey)?.get(raw.slice(1, -1))
      } else if (isColorAliasValue(raw)) {
        const segments = colorRefSegments((raw as ColorAliasValue).components.$ref)
        if (segments) resolvesThrough = ctx.analysis.edgeVia.get(nodeKey)?.get(segments.join('.'))
      }
      const scale = scaleFor(ctx.scales, ctx.set, flat.join('.'))
      const entry: WalkEntry = {
        path, flat, type: child.$type, value, contextOf,
        ...(deps !== undefined && deps.length > 0 ? { dependsOn: deps } : {}),
        ...(resolvesThrough !== undefined ? { resolvesThrough } : {}),
        ...(scale !== undefined ? { scale } : {})
      }
      ctx.entries.push(entry)
      continue
    }
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
      if (Object.keys(child).filter(k => !k.startsWith('$')).length === 0) {
        ctx.warnings.push(`${label}: empty group — skipped`)
        continue
      }
      walkGroup(child as Record<string, unknown>, path, flat, contextOf, contextName, ctx, origin)
    } else {
      ctx.warnings.push(`${label}: unsupported value — skipped`)
    }
  }
}

/**
 * Resolves a composed color's aliased alpha to a number (the referenced
 * token holds figma's percentage — 50 means 50%); undefined when the alpha
 * cannot resolve. A numeric or absent alpha passes through unchanged.
 */
function withNumericAlpha(
  value: ColorAliasValue,
  resolve: Record<string, unknown>,
  warnings: string[],
  label: string
): ColorAliasValue | undefined {
  if (value.alpha === undefined || typeof value.alpha === 'number') return value
  const alphaSegments = tokenRefSegments(value.alpha.$ref) ?? []
  const n = lookupFlat(resolve, alphaSegments)
  if (typeof n !== 'number') {
    warnings.push(`${label}: composed alpha reference "${value.alpha.$ref}" does not resolve to a number — kept as-is`)
    return undefined
  }
  return { ...value, alpha: n / 100 }
}

/** resolves a composed color's component reference and alpha to a concrete color */
function resolveComposed(
  value: ColorAliasValue,
  resolve: Record<string, unknown>,
  warnings: string[],
  label: string
): Color | undefined {
  const segments = colorRefSegments(value.components.$ref)
  if (segments === undefined) {
    warnings.push(`${label}: composed components reference "${value.components.$ref}" is not a token color reference — kept as-is`)
    return undefined
  }
  const base = lookupFlat(resolve, segments)
  if (!isColorValue(base) || !Array.isArray(base.components)) {
    warnings.push(`${label}: composed components reference "${value.components.$ref}" does not resolve to a color — kept as-is`)
    return undefined
  }
  if (typeof value.alpha === 'number') {
    return { ...base, alpha: value.alpha }
  }
  if (isPointerRefValue(value.alpha)) {
    const alphaSegments = tokenRefSegments(value.alpha.$ref) ?? []
    const n = lookupFlat(resolve, alphaSegments)
    if (typeof n !== 'number') {
      warnings.push(`${label}: composed alpha reference "${value.alpha.$ref}" does not resolve to a number — kept as-is`)
      return undefined
    }
    // the referenced token holds figma's percentage — 50 means 50%
    return { ...base, alpha: n / 100 }
  }
  return base
}

/** looks up a token's $value in the baked flat structure by its semantic path */
function lookupFlat(baked: Record<string, unknown>, flat: string[]): unknown {
  let current: unknown = baked
  for (const segment of flat) {
    if (typeof current !== 'object' || current === null) return undefined
    current = (current as Record<string, unknown>)[segment]
    if (current === undefined) return undefined
  }
  if (typeof current === 'object' && current !== null && '$value' in (current as object)) {
    return (current as Record<string, unknown>).$value
  }
  return current
}

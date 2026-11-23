import { isTreeToken, type TreeValue } from '../tree'
import { resolve, type ResolverDocument } from '../resolver-doc'

/**
 * Walks a resolved resolver document into renderable entries. The document's
 * own structure carries the semantics: sets are context-independent (their
 * aliases stay references so targets can emit `var()`), modifier contexts
 * resolve per input (values bake — the idiomatic form for per-mode blocks).
 * The last modifier in resolutionOrder is the primary axis: its contexts
 * become the target's mode blocks; earlier modifiers bake their default
 * context into the base.
 */

export interface Provenance {
  formula?: string
  colorOp?: Record<string, unknown>
  /** alpha override on an alias — normalized from the composed value shape */
  alpha?: number | string
  offset?: string | number
}

export interface WalkEntry {
  /** presentation path — how targets nest the token (namespaces, selectors) */
  path: string[]
  /** the token's flat semantic path — what `{dot.path}` aliases reference */
  flat: string[]
  type: string
  /** a single value, or a per-context map keyed by context name */
  value: TreeValue | Record<string, TreeValue>
  /** true when the value is a per-context map */
  modeMap: boolean
  /** the context keys of the owning modifier (empty for base entries) */
  modes: string[]
  /** the owning modifier's name (undefined for base entries) */
  contextOf?: string
  /** provenance for single values */
  provenance?: Provenance
  /** provenance per context, for mode-map tokens */
  modeProvenance?: Record<string, Provenance>
}

export interface WalkResult {
  /** context-independent entries: sets, plus earlier modifiers at their default context */
  base: WalkEntry[]
  /** the primary axis: one entry list per context, values baked */
  primary: { name: string; modes: string[]; byContext: Record<string, WalkEntry[]> } | null
  warnings: string[]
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
  const primaryName = modifierNames[modifierNames.length - 1] ?? null

  const base: WalkEntry[] = []

  // the default input — first context (or declared default) per modifier
  const defaultInput: Record<string, string> = {}
  for (const name of modifierNames) {
    const modifier = modifiers[name]
    if (!modifier) {
      warnings.push(`resolution order references unknown modifier "${name}"`)
      continue
    }
    defaultInput[name] = modifier.default ?? Object.keys(modifier.contexts)[0]
  }
  const defaultBaked = resolve(doc, defaultInput)
  warnings.push(...defaultBaked.warnings.map(w => `default: ${w}`))

  // flat paths contributed by sets — aliases to these stay references
  // (targets emit `var()`/identifier references); anything else bakes
  const baseFlatPaths = new Set<string>()
  for (const setName of setNames) {
    const set = sets[setName]
    if (!set) continue
    for (const source of set.sources) {
      collectPaths(source as Record<string, unknown>, [], baseFlatPaths)
    }
  }

  // sets — set→set aliases stay references, set→context aliases bake
  for (const setName of setNames) {
    const set = sets[setName]
    if (!set) {
      warnings.push(`resolution order references unknown set "${setName}"`)
      continue
    }
    for (const source of set.sources) {
      // bake=false (css targets): every set alias stays a reference — the
      // cascade resolves per mode; bake=true (code targets): set→set aliases
      // stay references, set→context aliases bake
      walkGroup(source as Record<string, unknown>, [], [], undefined, 'set', base, warnings, options.bake === true ? defaultBaked.tokens : undefined, baseFlatPaths)
    }
  }

  // earlier modifiers — default context, baked
  for (const name of modifierNames) {
    if (name === primaryName) continue
    const contextSources = modifiers[name].contexts[defaultInput[name]] ?? []
    for (const source of contextSources) {
      walkGroup(source as Record<string, unknown>, [pascal(name)], [], name, 'context', base, warnings, defaultBaked.tokens, baseFlatPaths)
    }
  }

  // primary modifier — one baked entry list per context
  let primary: WalkResult['primary'] = null
  if (primaryName !== null) {
    const modifier = modifiers[primaryName]
    const contextNames = Object.keys(modifier.contexts)
    const byContext: Record<string, WalkEntry[]> = {}
    for (const contextName of contextNames) {
      const input = { ...defaultInput, [primaryName]: contextName }
      const { tokens, warnings: resolveWarnings } = resolve(doc, input)
      warnings.push(...resolveWarnings.map(w => `${primaryName}/${contextName}: ${w}`))
      const entries: WalkEntry[] = []
      for (const source of modifier.contexts[contextName]) {
        walkGroup(source as Record<string, unknown>, [pascal(primaryName)], [], primaryName, 'context', entries, warnings, tokens, baseFlatPaths)
      }
      byContext[contextName] = entries
    }
    primary = { name: primaryName, modes: contextNames, byContext }
  }

  return { base, primary, warnings }
}

/** pascal-cases a modifier name for namespace presentation */
function pascal(name: string): string {
  return name.split(/[-_.]/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')
}

/**
 * Walks a token group into entries. When `baked` is provided, alias values
 * resolve through the baked flat structure — context-sourced tokens always
 * bake; set-sourced tokens keep aliases that point at other set tokens
 * (targets emit `var()`/identifier references) and bake the rest.
 */
function walkGroup(
  group: Record<string, unknown>,
  prefix: string[],
  flatPrefix: string[],
  contextOf: string | undefined,
  origin: 'set' | 'context',
  entries: WalkEntry[],
  warnings: string[],
  baked?: Record<string, unknown>,
  baseFlatPaths?: Set<string>
): void {
  for (const [key, child] of Object.entries(group)) {
    if (key.startsWith('$')) continue
    const path = [...prefix, key]
    const flat = [...flatPrefix, key]
    const label = flat.join('.')
    if (isTreeToken(child)) {
      const raw = child.$value
      let value: TreeValue = raw as TreeValue
      if (typeof raw === 'string' && /^\{[^{}]+\}$/.test(raw) && baked !== undefined) {
        const aliasPath = raw.slice(1, -1).split('.')
        const keepReference = origin === 'set' && baseFlatPaths?.has(aliasPath.join('.'))
        if (!keepReference) {
          const resolved = lookupFlat(baked, aliasPath)
          if (resolved === undefined) {
            warnings.push(`${label}: alias "${raw}" does not resolve in the baked structure — kept as reference`)
          } else {
            value = resolved as TreeValue
          }
        }
      }
      const entry: WalkEntry = { path, flat, type: child.$type, value, modeMap: false, modes: [], contextOf }
      entries.push(entry)
      continue
    }
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
      if (Object.keys(child).filter(k => !k.startsWith('$')).length === 0) {
        warnings.push(`${label}: empty group — skipped`)
        continue
      }
      walkGroup(child as Record<string, unknown>, path, flat, contextOf, origin, entries, warnings, baked, baseFlatPaths)
    } else {
      warnings.push(`${label}: unsupported value — skipped`)
    }
  }
}

/** collects the flat paths of every token in a source group */
function collectPaths(node: Record<string, unknown>, prefix: string[], into: Set<string>): void {
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$')) continue
    const path = [...prefix, key]
    if (isTreeToken(child)) {
      into.add(path.join('.'))
      continue
    }
    if (typeof child === 'object' && child !== null && !Array.isArray(child)) {
      collectPaths(child as Record<string, unknown>, path, into)
    }
  }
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

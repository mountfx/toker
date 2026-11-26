import { isColorValue, type Color } from '../color.ts'
import { remToPx } from '../units.ts'
import { isAliasString, isColorAliasValue, colorRefSegments } from '../token.ts'
import { camelName, createNameScope, escapeKeyword, mergeName, pascalName } from './naming.ts'
import {
  buildCodeModel,
  resolveRefId,
  type CodeLeaf,
  type CodeModel,
  type CodeNamespace
} from './code-model.ts'
import type { OutputTarget, RenderResult } from './types.ts'
import { walkResolver, type Analysis, type AxisEntries, type WalkEntry } from './walk.ts'
import type { ResolverDocument } from '../resolver-doc.ts'

/**
 * The shared code emitter: renders a code model into namespace-nested source
 * for the language targets (SwiftUI, Kotlin). Everything the two languages
 * share — namespace walking, leaf rendering, alias resolution — lives here;
 * each language descriptor supplies only its concrete syntax.
 *
 * The axis model: every modifier's contexts nest as namespaces, and a token
 * whose value references another modifier's layer becomes a function of that
 * axis (a generated per-axis enum resolves the reference) — the code-target
 * analogue of the CSS cascade. Tokens without cross-axis references stay
 * `static let`/`val`.
 */
export interface CodeLanguage {
  name: string
  filename: string
  keywords: Set<string>
  /** the namespace shape at every level: 'enum' (swift) | 'object' (kotlin) |
   *  'const' (react-native — object-literal nesting, comma-separated members) */
  namespaceKind: 'enum' | 'object' | 'const'
  header: string
  number(n: number, warnings: string[], label: string): string
  string(s: string): string
  color(c: Color): string
  /** a referenced color (or accessor expression) with an alpha applied — the reference must survive */
  colorWithAlpha(refExpr: string, alpha: number, warnings: string[], label: string): string
  /** the declared return type for a generated token type */
  returnType(type: string): string
  /** a function declaration for an axis-dependent token */
  funcDecl(name: string, params: { name: string; type: string; case: string }[], returnType: string, expr: string): string
  /** the declared name of an axis selection case (swift camelCase, kotlin PascalCase) */
  caseName(context: string): string
  /** the default-value expression for an axis case in this language — swift
   *  `.pink`, kotlin `SchemeAxis.pink`, react-native `'pink'`. The shared
   *  type-qualified form compiles in both enum languages. */
  caseExpr?(type: string, caseName: string): string
  valueDecl(name: string, expr: string): string
  /** a per-axis enum: selection cases + one accessor per reachable token.
   *  `deps`/`params` carry the accessor's own axis dependencies — a dep-ful
   *  accessor is a function of those axes (its call sites forward them);
   *  a dep-less one is a plain case property. */
  axisEnum(
    name: string,
    cases: string[],
    accessors: {
      name: string
      returnType: string
      deps: string[]
      params: { name: string; type: string; case: string }[]
      perCase: { case: string; expr: string }[]
    }[]
  ): string
  /** the call expression for a reference through an axis. Default: the
   *  enum-property form (`scheme.primaryLight`) — react-native overrides it:
   *  its axis selection is a string-literal union, so the per-case object is
   *  indexed (`Theme[theme].primary`). */
  accessorCall?(
    axis: { name: string; paramName: string; defaultCase: string },
    accessor: { name: string; deps: string[] },
    scopeAxes: string[] | undefined,
    axisEnums: Map<string, AxisEnumBuild>
  ): string
  /** the base expression for a declared scale's derived step. Default: the
   *  resolved identifier (`Tokens.Layout.Spacing.root`) — react-native
   *  overrides it: an object literal cannot reference its own siblings
   *  during initialization, so the step reads `this.root` inside a getter. */
  scaleBase?(step: { factor: number; base: string }, model: CodeModel, from: Record<string, string> | undefined): string | undefined
  /** a DTCG `fontWeight` value in the language's idiom — react-native
   *  renders the string form (`'400'`); undefined = the numeric default */
  fontWeight?(n: number, warnings: string[], label: string): string
  /** appended after the axis enums when the rendered content references it
   *  (react-native's `withAlpha` helper); null = unused, nothing appended */
  footer?(content: string): string | null
}

interface Ctx {
  warnings: string[]
  label: string
  /** the token's declared DTCG type — fontWeight renders per language idiom */
  type?: string
}

/** digit-leading names cannot be identifiers — the code targets merge them
 *  into their parent segment instead of escaping them */
function digitLeadingName(s: string): boolean {
  return /^\d/.test(s)
}

export function renderCode(doc: ResolverDocument, language: CodeLanguage): RenderResult {
  const warnings: string[] = []
  const { base, axes, analysis, warnings: walkWarnings } = walkResolver(doc, { bake: true })
  warnings.push(...walkWarnings)
  const model = buildCodeModel(base, axes, warnings, language.keywords)
  const axisEnums = buildAxisEnums(base, axes, analysis, model, language, warnings)
  // only axes that tokens actually depend on — directly or through an
  // accessor's own signature — get their selection enum; a single-axis
  // document has no cross-axis references and emits none
  const depended = new Set<string>()
  const collectDeps = (entries: WalkEntry[]): void => {
    for (const entry of entries) entry.dependsOn?.forEach(d => depended.add(d))
  }
  collectDeps(base)
  for (const axis of axes) {
    for (const entries of Object.values(axis.byContext)) collectDeps(entries)
  }
  for (const axisEnum of axisEnums.values()) {
    for (const accessor of axisEnum.accessors.values()) {
      accessor.deps.forEach(d => depended.add(d))
    }
  }
  for (const axisName of [...axisEnums.keys()]) {
    if (!depended.has(axisName)) axisEnums.delete(axisName)
  }

  const lines: string[] = []
  for (const child of model.root.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, 1, lines, model, language, warnings, axisEnums)
    } else {
      renderLeaf(child, '  ', model, language, warnings, axisEnums, lines)
    }
  }
  let content = language.header
  if (lines.length > 0) {
    // the root declaration: a keyword-namespaced type (swift/kotlin) or an
    // object literal (react-native — its members are comma-separated)
    const rootOpen = language.namespaceKind === 'const' ? 'export const Tokens = {' : `${language.namespaceKind} Tokens {`
    content += `\n${rootOpen}\n` + lines.join('\n') + '\n}\n'
  }
  for (const axisEnum of axisEnums.values()) {
    const decl = language.axisEnum(
      axisEnum.name,
      axisEnum.cases,
      [...axisEnum.accessors.values()].map(a => ({
        name: a.name,
        returnType: a.returnType,
        deps: a.deps,
        params: a.params,
        perCase: a.perCase.map(({ case: c, expr }) => ({ case: c, expr }))
      }))
    )
    content += '\n' + decl + '\n'
  }
  const footer = language.footer?.(content) ?? null
  if (footer !== null) content += '\n' + footer + '\n'
  return { files: [{ name: language.filename, content }], warnings }
}

export interface AxisEnumBuild {
  name: string
  paramName: string
  defaultCase: string
  cases: string[]
  accessors: Map<string, {
    name: string
    returnType: string
    deps: string[]
    params: { name: string; type: string; case: string }[]
    perCase: { case: string; expr: string }[]
  }>
}

/**
 * One enum per axis: the selection cases (the context names) and, for every
 * path the axis OWNS (wins for at least one of its contexts), an accessor
 * resolving to the winning entry's value under that case's combination —
 * resolver §6 as code. The winner scan walks resolutionOrder from the end,
 * so shadowed paths (a later axis defines them) never appear here.
 */
function buildAxisEnums(
  base: WalkEntry[],
  axes: AxisEntries[],
  analysis: Analysis,
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[]
): Map<string, AxisEnumBuild> {
  const out = new Map<string, AxisEnumBuild>()
  const orderIndex = new Map(axes.map((a, i) => [a.name, i]))
  const sortByOrder = (axes0: Set<string>): string[] =>
    [...axes0].sort((a, b) => (orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER))

  // the entries per context — the default context's live in the base layer
  const perContext = new Map<string, Map<string, Map<string, WalkEntry>>>()
  for (const axis of axes) {
    const contexts = new Map<string, Map<string, WalkEntry>>()
    for (const mode of axis.modes) contexts.set(mode, new Map())
    for (const entry of base) {
      if (entry.contextOf === axis.name) contexts.get(axis.default)?.set(entry.flat.join('.'), entry)
    }
    for (const mode of axis.modes) {
      for (const entry of axis.byContext[mode] ?? []) contexts.get(mode)?.set(entry.flat.join('.'), entry)
    }
    perContext.set(axis.name, contexts)
  }

  for (const axis of axes) {
    const name = `${pascalName(axis.name)}Axis`
    const paramName = camelName(axis.name)
    const caseScope = createNameScope(warnings, name)
    const cases = axis.modes.map(mode => caseScope.claim(escapeKeyword(language.caseName(mode), language.keywords), `${axis.name}/${mode}`))
    const defaultCase = cases[axis.modes.indexOf(axis.default)] ?? cases[0]
    const contexts = perContext.get(axis.name)!

    const accessorScope = createNameScope(warnings, name)
    const accessors = new Map<string, { name: string; returnType: string; deps: string[]; params: { name: string; type: string; case: string }[]; perCase: { case: string; expr: string }[] }>()
    // the axis's own paths, in first-seen order across its contexts
    const flats: string[] = []
    const seen = new Set<string>()
    for (const mode of axis.modes) {
      for (const flat of contexts.get(mode)!.keys()) {
        if (!seen.has(flat)) {
          seen.add(flat)
          flats.push(flat)
        }
      }
    }
    for (const flat of flats) {
      const signature = new Set<string>()
      const perCase: { case: string; expr: string }[] = []
      let entryType: string | undefined
      for (const [modeIndex, mode] of axis.modes.entries()) {
        // the axis must OWN the path for this case — a later axis defining it
        // shadows the accessor (that axis's enum carries the value)
        if (analysis.winner(axis.name, mode, flat) !== axis.name) continue
        const entry = contexts.get(mode)?.get(flat)
        if (entry === undefined) continue
        entryType ??= entry.type
        const ctx: Ctx = { warnings, label: `${axis.name}/${mode}/${flat}`, type: entry.type }
        const combination: Record<string, string> = { [axis.name]: mode }
        const expr = valueExpr(entry.value, model, ctx, language, out, {
          dependsOn: entry.dependsOn,
          resolvesThrough: entry.resolvesThrough,
          from: combination,
          scopeAxes: entry.dependsOn,
          scaleStep: entry.scaleStep
        })
        if (expr === null) continue
        perCase.push({ case: cases[modeIndex], expr })
        for (const dep of entry.dependsOn ?? []) signature.add(dep)
      }
      if (perCase.length !== axis.modes.length || entryType === undefined) {
        // the path must be owned by EVERY context — a partially-defined path
        // has inputs where it does not exist, and any emitted value would lie
        warnings.push(`${axis.name}/${flat}: not defined in every context — no accessor emitted`)
        continue
      }
      // a digit-leading path merges into the axis — its parent segment
      const rawName = camelName(flat)
      const accessorName = accessorScope.claim(digitLeadingName(rawName) ? mergeName(axis.name, flat) : rawName, `${axis.name}/${flat}`)
      // the accessor's own axis dependencies become its parameters — a
      // dep-ful accessor is a function of those axes (its call sites forward
      // them); the default for a non-forwarded dep is that axis's default
      // context, derived from the axes list (a later-axis dep has no built
      // enum yet — the cyclic-layering case)
      const deps = sortByOrder(signature)
      const params = deps.map(dep => {
        const depDefault = axes.find(a => a.name === dep)?.default ?? ''
        return { name: camelName(dep), type: `${pascalName(dep)}Axis`, case: language.caseName(depDefault) }
      })
      accessors.set(flat, { name: accessorName, returnType: language.returnType(entryType), deps, params, perCase })
    }

    out.set(axis.name, { name, paramName, defaultCase: defaultCase ?? '', cases, accessors })
  }
  return out
}

function renderNamespace(
  ns: CodeNamespace,
  depth: number,
  out: string[],
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[],
  axisEnums: Map<string, AxisEnumBuild>
): void {
  const pad = '  '.repeat(depth)
  const open = language.namespaceKind === 'const' ? `${ns.declared}: {` : `${language.namespaceKind} ${ns.declared} {`
  out.push(`${pad}${open}`)
  for (const child of ns.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, depth + 1, out, model, language, warnings, axisEnums)
    } else {
      renderLeaf(child, '  '.repeat(depth + 1), model, language, warnings, axisEnums, out)
    }
  }
  // object-literal members are comma-separated — the trailing comma is
  // legal and keeps every close uniform
  out.push(language.namespaceKind === 'const' ? `${pad}},` : `${pad}}`)
}

interface RefScope {
  /** the enclosing function's axes — their params are in scope for forwarding */
  dependsOn?: string[]
  /** the axis whose selection resolves this token's cross-axis reference */
  resolvesThrough?: string
  /** the axis combination for same-combination static resolution */
  from?: Record<string, string>
  /** alias of dependsOn — the forwarding scope */
  scopeAxes?: string[]
  /** this step's integer multiple of its scale group's base (§4.3) */
  scaleStep?: { factor: number; base: string }
}

function renderLeaf(
  leaf: CodeLeaf,
  pad: string,
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[],
  axisEnums: Map<string, AxisEnumBuild>,
  out: string[]
): void {
  const ctx: Ctx = {
    warnings,
    label: leaf.path.join('.'),
    type: leaf.type
  }
  const name = lastName(leaf.id.single)
  const expr = valueExpr(leaf.value, model, ctx, language, axisEnums, {
    dependsOn: leaf.dependsOn,
    resolvesThrough: leaf.resolvesThrough,
    from: leaf.axisContext,
    scopeAxes: leaf.dependsOn,
    scaleStep: leaf.scaleStep
  })
  if (expr === null) return
  if (leaf.dependsOn !== undefined && leaf.dependsOn.length > 0) {
    const params = leaf.dependsOn.map(axisName => {
      const axisEnum = axisEnums.get(axisName)
      return { name: axisEnum?.paramName ?? camelName(axisName), type: axisEnum?.name ?? `${pascalName(axisName)}Axis`, case: axisEnum?.defaultCase ?? '' }
    })
    out.push(`${pad}${language.funcDecl(name, params, language.returnType(leaf.type), expr)}`)
  } else {
    out.push(`${pad}${language.valueDecl(name, expr)}`)
  }
}

function lastName(identifier: string): string {
  const dot = identifier.lastIndexOf('.')
  return dot === -1 ? identifier : identifier.slice(dot + 1)
}

/** the call expression for a reference through an axis, forwarding the
 *  accessor's own axis dependencies from the enclosing scope (defaults fill
 *  the rest). Languages override the shape: swift/kotlin select through the
 *  enum case (`season.tint(brand)`), react-native indexes the per-case
 *  object (`Season[season].tint(brand)`). */
function accessorCall(
  language: CodeLanguage,
  axisEnum: AxisEnumBuild,
  accessor: { name: string; deps: string[] },
  scopeAxes: string[] | undefined,
  axisEnums: Map<string, AxisEnumBuild>
): string {
  if (language.accessorCall !== undefined) {
    return language.accessorCall(axisEnum, accessor, scopeAxes, axisEnums)
  }
  if (accessor.deps.length === 0) return `${axisEnum.paramName}.${accessor.name}`
  const args = accessor.deps.map(dep => {
    const depEnum = axisEnums.get(dep)
    if (scopeAxes !== undefined && scopeAxes.includes(dep) && depEnum !== undefined) {
      return depEnum.paramName
    }
    return `${depEnum?.name ?? `${pascalName(dep)}Axis`}.${depEnum?.defaultCase ?? ''}`
  })
  return `${axisEnum.paramName}.${accessor.name}(${args.join(', ')})`
}

function valueExpr(
  value: unknown,
  model: CodeModel,
  ctx: Ctx,
  language: CodeLanguage,
  axisEnums: Map<string, AxisEnumBuild>,
  refs: RefScope
): string | null {
  // a declared scale's integer-factor step renders base-relative — the
  // derivation the document baked stays visible in the platform's idiom
  // (`root * 2`), with the reference machinery qualifying the base exactly
  // as it qualifies every other reference; no factor → the literal value
  const numeric = (px: number): string => {
    if (refs.scaleStep === undefined) return language.number(px, ctx.warnings, ctx.label)
    let baseId = language.scaleBase?.(refs.scaleStep, model, refs.from)
    if (baseId === undefined) {
      baseId = resolveRefId(model, refs.scaleStep.base, ctx.warnings, ctx.label, refs.from)
    }
    if (baseId === undefined) {
      ctx.warnings.push(`${ctx.label}: scale base "${refs.scaleStep?.base}" does not resolve — rendering the literal value`)
      return language.number(px, ctx.warnings, ctx.label)
    }
    return refs.scaleStep.factor === 1 ? baseId : `${baseId} * ${refs.scaleStep.factor}`
  }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    // native code has no rem concept — the spec equates px with dp/pt, so
    // rem converts to its px equivalent; px passes through verbatim
    const v = value as { value: number; unit: string }
    return numeric(v.unit === 'rem' ? remToPx(v.value) : v.value)
  }
  if (typeof value === 'string') {
    if (isAliasString(value)) {
      const refPath = value.slice(1, -1)
      // a reference into a switchable layer resolves through that axis's
      // accessor — the code-target analogue of `var(--primary-light)`
      if (refs.resolvesThrough !== undefined && refs.scopeAxes?.includes(refs.resolvesThrough)) {
        const axisEnum = axisEnums.get(refs.resolvesThrough)
        const accessor = axisEnum?.accessors.get(refPath)
        if (axisEnum !== undefined && accessor !== undefined) {
          return accessorCall(language, axisEnum, accessor, refs.scopeAxes, axisEnums)
        }
      }
      const id = resolveRefId(model, refPath, ctx.warnings, ctx.label, refs.from)
      if (id === undefined) return null
      // the referenced leaf may itself be an axis-dependent function — the
      // reference is then a call, forwarding the enclosing scope's axes and
      // defaulting the rest
      return id + functionCallArgs(model, refPath, refs, axisEnums, language)
    }
    return language.string(value)
  }
  if (typeof value === 'number') {
    if (ctx.type === 'fontWeight' && language.fontWeight !== undefined) {
      return language.fontWeight(value, ctx.warnings, ctx.label)
    }
    return numeric(value)
  }
  if (typeof value === 'boolean') return String(value)
  if (isColorAliasValue(value)) {
    const segments = colorRefSegments(value.components.$ref)
    if (segments === undefined || typeof value.alpha !== 'number') {
      ctx.warnings.push(`${ctx.label}: composed color reference could not be resolved — skipped`)
      return null
    }
    let refExpr: string | null = null
    if (refs.resolvesThrough !== undefined && refs.scopeAxes?.includes(refs.resolvesThrough)) {
      const axisEnum = axisEnums.get(refs.resolvesThrough)
      const accessor = axisEnum?.accessors.get(segments.join('.'))
      if (axisEnum !== undefined && accessor !== undefined) {
        refExpr = accessorCall(language, axisEnum, accessor, refs.scopeAxes, axisEnums)
      }
    }
    if (refExpr === null) {
      const id = resolveRefId(model, segments.join('.'), ctx.warnings, ctx.label, refs.from)
      if (id === undefined) return null
      refExpr = id + functionCallArgs(model, segments.join('.'), refs, axisEnums, language)
    }
    if (value.alpha === 1) return refExpr
    return language.colorWithAlpha(refExpr, value.alpha, ctx.warnings, ctx.label)
  }
  if (isColorValue(value)) return language.color(value)
  ctx.warnings.push(`${ctx.label}: unsupported value — skipped`)
  return null
}

/** the argument list for referencing an axis-dependent token: its own axis
 *  dependencies become the call's arguments — the enclosing scope forwards
 *  the axes it holds, the rest take their default case */
function functionCallArgs(
  model: CodeModel,
  refPath: string,
  refs: RefScope,
  axisEnums: Map<string, AxisEnumBuild>,
  language: CodeLanguage
): string {
  const segments = refPath.split('.').filter(s => s.length > 0)
  const target = (refs.from !== undefined ? model.lookupInCombination(refs.from, segments) : undefined) ?? model.lookup(segments)
  const deps = target?.dependsOn
  if (deps === undefined || deps.length === 0) return ''
  const args = deps.map(dep => {
    const depEnum = axisEnums.get(dep)
    if (refs.scopeAxes !== undefined && refs.scopeAxes.includes(dep)) {
      return depEnum?.paramName ?? camelName(dep)
    }
    const type = depEnum?.name ?? `${pascalName(dep)}Axis`
    const caseName = depEnum?.defaultCase ?? ''
    return language.caseExpr !== undefined ? language.caseExpr(type, caseName) : `${type}.${caseName}`
  })
  return `(${args.join(', ')})`
}

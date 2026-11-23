import { hexToColor, isColorValue, isHex, type Color } from '../color'
import { isAliasString, type Tree } from '../tree'
import {
  buildCodeModel,
  isComputed,
  resolveRefId,
  type CodeLeaf,
  type CodeNamespace,
  type CodeModel
} from './code-model'
import type { OutputTarget, RenderResult } from './types'
import { walkTree } from './walk'

/**
 * The shared code emitter: renders a code model into namespace-nested source
 * for the language targets (SwiftUI, Kotlin). Everything the two languages
 * share — namespace walking, leaf rendering, computed properties, alias and
 * alpha handling, formula and color-op expression assembly — lives here;
 * each language descriptor supplies only its concrete syntax.
 */
export interface CodeLanguage {
  name: string
  filename: string
  keywords: Set<string>
  /** the namespace keyword at every level: 'enum' (swift) | 'object' (kotlin) */
  namespaceKind: 'enum' | 'object'
  header: string
  /** the OKLab helper preamble, appended when a color op is emitted */
  helpers: string
  /** the color type used in computed declarations */
  colorType: string
  /** the literal for unrepresentable expressions */
  nil: string
  number(n: number, warnings: string[], label: string): string
  string(s: string): string
  color(c: Color): string
  valueDecl(name: string, expr: string): string
  computedDecl(name: string, type: string, expr: string): string
  /** a formula reference: identity / `.toDouble()` */
  formulaRef(id: string | undefined): string
  mixCall(a: string, b: string, t: string): string
  alphaApply(receiver: string, amount: string): string
}

interface Ctx {
  currentMode: string | null
  warnings: string[]
  label: string
  alpha?: number | string
}

export function renderCode(tree: Tree, language: CodeLanguage): RenderResult {
  const warnings: string[] = []
  const { entries } = walkTree(tree)
  const model = buildCodeModel(tree, entries, warnings, language.keywords)

  const lines: string[] = []
  let needsHelpers = false
  const onColorOp = (): void => {
    needsHelpers = true
  }
  for (const collection of model.collections) {
    renderNamespace(collection, 1, lines, model, language, warnings, onColorOp)
  }
  let content = language.header
  if (lines.length > 0) {
    content += `\n${language.namespaceKind} Tokens {\n` + lines.join('\n') + '\n}\n'
    if (needsHelpers) content += language.helpers
  }
  return { files: [{ name: language.filename, content }], warnings }
}

function renderNamespace(
  ns: CodeNamespace,
  depth: number,
  out: string[],
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[],
  onColorOp: () => void
): void {
  const pad = '  '.repeat(depth)
  out.push(`${pad}${language.namespaceKind} ${ns.declared} {`)
  for (const child of ns.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, depth + 1, out, model, language, warnings, onColorOp)
    } else {
      renderLeaf(child, null, depth + 1, out, model, language, warnings, onColorOp)
    }
  }
  for (const { mode, declared } of ns.modeDeclarations) {
    out.push(`${pad}  ${language.namespaceKind} ${declared} {`)
    for (const leaf of ns.modeLeaves) {
      if (leaf.modeValues?.[mode] === undefined) continue
      renderLeaf(leaf, mode, depth + 2, out, model, language, warnings, onColorOp)
    }
    out.push(`${pad}  }`)
  }
  out.push(`${pad}}`)
}

function renderLeaf(
  leaf: CodeLeaf,
  mode: string | null,
  depth: number,
  out: string[],
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[],
  onColorOp: () => void
): void {
  const pad = '  '.repeat(depth)
  const ctx: Ctx = {
    currentMode: mode,
    warnings,
    label: leaf.path.join('.'),
    alpha: mode === null ? leaf.provenance?.alpha : undefined
  }
  const name = lastName(mode === null ? leaf.id.single ?? '' : leaf.id.modes?.get(mode) ?? '')
  if (mode === null && isComputed(leaf)) {
    const prov = leaf.provenance!
    if (prov.formula !== undefined) {
      const expr = formulaExpr(prov.formula, model, ctx, language)
      if (expr !== null) out.push(`${pad}${language.computedDecl(name, 'Double', expr)}`)
      return
    }
    if (prov.colorOp !== undefined) {
      onColorOp()
      const expr = opExpr(prov.colorOp, model, ctx, language)
      if (expr !== null) out.push(`${pad}${language.computedDecl(name, language.colorType, expr)}`)
      return
    }
  }
  const value = mode === null ? leaf.value : leaf.modeValues?.[mode]
  if (value === undefined) return
  const modeProv = mode === null ? undefined : leaf.modeProvenance?.[mode]
  if (modeProv !== undefined && (modeProv.formula !== undefined || modeProv.colorOp !== undefined)) {
    warnings.push(`${leaf.path.join('.')}: derived per-mode tokens render as literals — the formula is not re-expressed per mode`)
  }
  if (mode !== null) ctx.alpha = leaf.modeProvenance?.[mode]?.alpha
  const expr = valueExpr(value, model, ctx, language)
  if (expr !== null) out.push(`${pad}${language.valueDecl(name, expr)}`)
}

function lastName(identifier: string): string {
  const dot = identifier.lastIndexOf('.')
  return dot === -1 ? identifier : identifier.slice(dot + 1)
}

/** `{Layout.radius} * 0.6` → `Tokens.Layout.radius * 0.6` (language-shaped refs) */
function formulaExpr(formula: string, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  return formula.replace(/\{([^{}]+)\}/g, (_, ref: string) => {
    return language.formulaRef(resolveRefId(model, ref, ctx.currentMode, ctx.warnings, ctx.label))
  })
}

function opExpr(op: Record<string, unknown>, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  const colorArg = (value: unknown): string => {
    if (typeof value === 'string' && isAliasString(value)) {
      return resolveRefId(model, value.slice(1, -1), ctx.currentMode, ctx.warnings, ctx.label) ?? language.nil
    }
    if (isColorValue(value)) return language.color(value)
    if (isHex(value)) return language.color(hexToColor(value)!)
    if (typeof value === 'number') return language.number(value, ctx.warnings, ctx.label)
    ctx.warnings.push(`${ctx.label}: color op argument is not renderable`)
    return language.nil
  }
  switch (op.$op) {
    case 'mix':
      return language.mixCall(
        colorArg(op.a),
        colorArg(op.b),
        language.number(typeof op.t === 'number' ? op.t : 0.5, ctx.warnings, ctx.label)
      )
    case 'darken':
      return `${colorArg(op.color)}.oklabShift(-${language.number(typeof op.amount === 'number' ? op.amount : 0, ctx.warnings, ctx.label)})`
    case 'lighten':
      return `${colorArg(op.color)}.oklabShift(${language.number(typeof op.amount === 'number' ? op.amount : 0, ctx.warnings, ctx.label)})`
    case 'alpha':
      return language.alphaApply(
        colorArg(op.color),
        language.number(typeof op.amount === 'number' ? op.amount : 1, ctx.warnings, ctx.label)
      )
    default:
      ctx.warnings.push(`${ctx.label}: unknown color op "${String(op.$op)}" — skipped`)
      return null
  }
}

function valueExpr(value: unknown, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  if (typeof value === 'object' && value !== null && '$op' in value) {
    return opExpr(value as unknown as Record<string, unknown>, model, ctx, language)
  }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    return language.number((value as unknown as { value: number }).value, ctx.warnings, ctx.label)
  }
  if (typeof value === 'string') {
    if (isAliasString(value)) return aliasExpr(value, model, ctx, language)
    return language.string(value)
  }
  if (typeof value === 'number') return language.number(value, ctx.warnings, ctx.label)
  if (typeof value === 'boolean') return String(value)
  if (isColorValue(value)) return language.color(value)
  ctx.warnings.push(`${ctx.label}: unsupported value — skipped`)
  return null
}

function aliasExpr(value: string, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  const id = resolveRefId(model, value.slice(1, -1), ctx.currentMode, ctx.warnings, ctx.label)
  if (id === undefined) return null
  const alpha = ctx.alpha
  if (alpha !== undefined) {
    if (typeof alpha === 'number') {
      return language.alphaApply(id, language.number(alpha, ctx.warnings, ctx.label))
    }
    if (typeof alpha === 'string') {
      const alphaId = resolveRefId(model, alpha.slice(1, -1), ctx.currentMode, ctx.warnings, ctx.label)
      if (alphaId === undefined) {
        ctx.warnings.push(`${ctx.label}: alpha reference does not resolve — emitted without alpha`)
        return id
      }
      // the referenced token holds figma's percentage (50 = 50%) — apply wants 0..1
      return language.alphaApply(id, `${alphaId} / 100`)
    }
  }
  return id
}

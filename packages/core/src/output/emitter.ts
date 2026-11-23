import { hexToColor, isColorValue, isHex, type Color } from '../color'
import { remToPx } from '../units'
import { isAliasString } from '../tree'
import {
  buildCodeModel,
  resolveRefId,
  type CodeLeaf,
  type CodeModel,
  type CodeNamespace
} from './code-model'
import type { RenderResult } from './types'
import { walkResolver } from './walk'
import type { ResolverDocument } from '../resolver-doc'

/**
 * The shared code emitter: renders a code model into namespace-nested source
 * for the language targets (SwiftUI, Kotlin). Everything the two languages
 * share — namespace walking, leaf rendering, alias handling — lives here;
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
  mixCall(a: string, b: string, t: string): string
  alphaApply(receiver: string, amount: string): string
}

interface Ctx {
  warnings: string[]
  label: string
  alpha?: number | string
}

export function renderCode(doc: ResolverDocument, language: CodeLanguage): RenderResult {
  const warnings: string[] = []
  const { base, primary, warnings: walkWarnings } = walkResolver(doc, { bake: true })
  warnings.push(...walkWarnings)
  const model = buildCodeModel(
    base,
    primary !== null
      ? { name: primary.name, contexts: primary.modes.map(mode => ({ name: mode, entries: primary.byContext[mode] ?? [] })) }
      : { name: 'Default', contexts: [] },
    warnings,
    language.keywords
  )

  const lines: string[] = []
  let needsHelpers = false
  const onColorOp = (): void => {
    needsHelpers = true
  }
  for (const child of model.root.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, 1, lines, model, language, warnings, onColorOp)
    } else {
      renderLeaf(child, depth1(), model, language, warnings, onColorOp, lines)
    }
  }
  let content = language.header
  if (lines.length > 0) {
    content += `\n${language.namespaceKind} Tokens {\n` + lines.join('\n') + '\n}\n'
    if (needsHelpers) content += language.helpers
  }
  return { files: [{ name: language.filename, content }], warnings }
}

function depth1(): string {
  return '  '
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
      renderLeaf(child, '  '.repeat(depth + 1), model, language, warnings, onColorOp, out)
    }
  }
  out.push(`${pad}}`)
}

function renderLeaf(
  leaf: CodeLeaf,
  pad: string,
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[],
  _onColorOp: () => void,
  out: string[]
): void {
  const ctx: Ctx = {
    warnings,
    label: leaf.path.join('.'),
    alpha: leaf.provenance?.alpha
  }
  const name = lastName(leaf.id.single)
  const expr = valueExpr(leaf.value, model, ctx, language)
  if (expr !== null) out.push(`${pad}${language.valueDecl(name, expr)}`)
}

function lastName(identifier: string): string {
  const dot = identifier.lastIndexOf('.')
  return dot === -1 ? identifier : identifier.slice(dot + 1)
}

function valueExpr(value: unknown, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  if (typeof value === 'object' && value !== null && '$op' in value) {
    return opExpr(value as unknown as Record<string, unknown>, model, ctx, language)
  }
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    // native code has no rem concept — the spec equates px with dp/pt, so
    // rem converts to its px equivalent; px passes through verbatim
    const v = value as { value: number; unit: string }
    return language.number(v.unit === 'rem' ? remToPx(v.value) : v.value, ctx.warnings, ctx.label)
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
  const id = resolveRefId(model, value.slice(1, -1), ctx.warnings, ctx.label)
  if (id === undefined) return null
  const alpha = ctx.alpha
  if (alpha !== undefined) {
    if (typeof alpha === 'number') {
      return language.alphaApply(id, language.number(alpha, ctx.warnings, ctx.label))
    }
    if (typeof alpha === 'string') {
      const alphaId = resolveRefId(model, alpha.slice(1, -1), ctx.warnings, ctx.label)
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

function opExpr(op: Record<string, unknown>, model: CodeModel, ctx: Ctx, language: CodeLanguage): string | null {
  const colorArg = (value: unknown): string => {
    if (typeof value === 'string' && isAliasString(value)) {
      return resolveRefId(model, value.slice(1, -1), ctx.warnings, ctx.label) ?? language.nil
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

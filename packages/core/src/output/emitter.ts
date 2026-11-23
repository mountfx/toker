import { isColorValue, type Color } from '../color'
import { remToPx } from '../units'
import { isAliasString } from '../token'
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
 * share — namespace walking, leaf rendering, alias resolution — lives here;
 * each language descriptor supplies only its concrete syntax. Documents carry
 * concrete values (the construct bakes derivations), so the emitter renders
 * literals and alias references — nothing else.
 */
export interface CodeLanguage {
  name: string
  filename: string
  keywords: Set<string>
  /** the namespace keyword at every level: 'enum' (swift) | 'object' (kotlin) */
  namespaceKind: 'enum' | 'object'
  header: string
  number(n: number, warnings: string[], label: string): string
  string(s: string): string
  color(c: Color): string
  valueDecl(name: string, expr: string): string
}

interface Ctx {
  warnings: string[]
  label: string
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
  for (const child of model.root.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, 1, lines, model, language, warnings)
    } else {
      renderLeaf(child, '  ', model, language, warnings, lines)
    }
  }
  let content = language.header
  if (lines.length > 0) {
    content += `\n${language.namespaceKind} Tokens {\n` + lines.join('\n') + '\n}\n'
  }
  return { files: [{ name: language.filename, content }], warnings }
}

function renderNamespace(
  ns: CodeNamespace,
  depth: number,
  out: string[],
  model: CodeModel,
  language: CodeLanguage,
  warnings: string[]
): void {
  const pad = '  '.repeat(depth)
  out.push(`${pad}${language.namespaceKind} ${ns.declared} {`)
  for (const child of ns.children) {
    if (child.kind === 'namespace') {
      renderNamespace(child, depth + 1, out, model, language, warnings)
    } else {
      renderLeaf(child, '  '.repeat(depth + 1), model, language, warnings, out)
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
  out: string[]
): void {
  const ctx: Ctx = {
    warnings,
    label: leaf.path.join('.')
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
  if (typeof value === 'object' && value !== null && 'unit' in value) {
    // native code has no rem concept — the spec equates px with dp/pt, so
    // rem converts to its px equivalent; px passes through verbatim
    const v = value as { value: number; unit: string }
    return language.number(v.unit === 'rem' ? remToPx(v.value) : v.value, ctx.warnings, ctx.label)
  }
  if (typeof value === 'string') {
    if (isAliasString(value)) {
      const id = resolveRefId(model, value.slice(1, -1), ctx.warnings, ctx.label)
      return id ?? null
    }
    return language.string(value)
  }
  if (typeof value === 'number') return language.number(value, ctx.warnings, ctx.label)
  if (typeof value === 'boolean') return String(value)
  if (isColorValue(value)) return language.color(value)
  ctx.warnings.push(`${ctx.label}: unsupported value — skipped`)
  return null
}

/**
 * Math expression evaluation for dimension/number token values
 * (`{Layout.radius} * 0.6`). Uses expr-eval — the same library Tokens Studio
 * uses — with `{dot.path}` references resolved by the caller so cycles and
 * alias chains stay the construct's responsibility.
 */
import { Parser } from 'expr-eval'

const REF_RE = /\{([^{}]+)\}/g

/** a value string that is exactly one reference — an alias, not an expression */
export function isAliasValue(s: string): boolean {
  return /^\{[^{}]+\}$/.test(s.trim())
}

export function expressionRefs(expr: string): string[] {
  return [...expr.matchAll(REF_RE)].map(m => m[1])
}

export interface NumericOperand {
  value: number
  unit?: string
}

export type MathResult = { ok: true; value: number; unit?: string } | { ok: false; issue: string }

/**
 * Evaluates an expression. `resolve` returns the numeric operand for a
 * `{reference}` (through alias chains) or undefined when it does not resolve
 * to a number. Unit rules: operands carrying units must agree; unitless
 * operands mix freely; the result carries the operands' unit.
 */
export function evaluateMath(
  expr: string,
  resolve: (path: string) => NumericOperand | undefined
): MathResult {
  const refs = [...new Set(expressionRefs(expr))]
  if (refs.length === 0) {
    return { ok: false, issue: 'expression contains no {reference}' }
  }
  const scope: Record<string, number> = {}
  const units: (string | undefined)[] = []
  let replaced = expr
  for (const [i, ref] of refs.entries()) {
    const operand = resolve(ref)
    if (operand === undefined) {
      return { ok: false, issue: `reference "{${ref}}" does not resolve to a number` }
    }
    scope[`__v${i}`] = operand.value
    units.push(operand.unit)
    replaced = replaced.split(`{${ref}}`).join(`__v${i}`)
  }
  const carry = units.filter((u): u is string => u !== undefined)
  const distinct = [...new Set(carry)]
  if (distinct.length > 1) {
    return { ok: false, issue: `mixed units in expression: ${distinct.join(', ')}` }
  }
  try {
    const value = new Parser().evaluate(replaced, scope)
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ok: false, issue: `expression does not evaluate to a finite number: ${expr}` }
    }
    return { ok: true, value, unit: distinct[0] }
  } catch (e) {
    return { ok: false, issue: `expression failed to evaluate: ${expr} — ${e instanceof Error ? e.message : String(e)}` }
  }
}

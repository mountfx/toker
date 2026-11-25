/**
 * Identifier mappers for the code targets. Token paths are figma names kept
 * verbatim (`Color/Primary/500`, `border radius`) — each target maps them to
 * legal identifiers in its own style, deterministically.
 */

/** splits a name into its alphanumeric word chunks ("border-radius" → [border, radius]) */
function chunks(s: string): string[] {
  return s.match(/[A-Za-z0-9]+/g) ?? []
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()
}

/** kebab-case for a whole path: ["Color", "Primary", "500"] → "color-primary-500" */
export function kebabPath(segments: string[]): string {
  return segments
    .map(s => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(s => s.length > 0)
    .join('-')
}

/** camelCase for a leaf identifier: "Primary" → "primary", "500" → "_500" */
export function camelName(s: string): string {
  const parts = chunks(s)
  if (parts.length === 0) return ''
  let out = parts[0].toLowerCase() + parts.slice(1).map(capitalize).join('')
  if (/^\d/.test(out)) out = `_${out}`
  return out
}

/** PascalCase for type/namespace names: "border radius" → "BorderRadius", "3xl" → "_3xl" */
export function pascalName(s: string): string {
  const parts = chunks(s)
  if (parts.length === 0) return ''
  let out = parts.map(capitalize).join('')
  if (/^\d/.test(out)) out = `_${out}`
  return out
}

/** the presentation namespace for a modifier name: "my-theme" → "MyTheme" */
export function modifierNamespace(name: string): string {
  return name.split(/[-_.]/).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')
}

export const SWIFT_KEYWORDS = new Set([
  'associatedtype', 'class', 'deinit', 'enum', 'extension', 'fileprivate', 'func', 'import', 'init',
  'inout', 'internal', 'let', 'open', 'operator', 'private', 'protocol', 'public', 'static',
  'struct', 'subscript', 'typealias', 'var', 'break', 'case', 'catch', 'continue', 'default',
  'defer', 'do', 'else', 'fallthrough', 'for', 'guard', 'if', 'in', 'repeat', 'return', 'throw',
  'switch', 'where', 'while', 'as', 'false', 'is', 'nil', 'self', 'Self', 'super', 'throws', 'true', 'try'
])

export const KOTLIN_KEYWORDS = new Set([
  'as', 'break', 'class', 'continue', 'do', 'else', 'false', 'for', 'fun', 'if', 'in', 'interface',
  'is', 'null', 'object', 'package', 'return', 'super', 'this', 'throw', 'true', 'try', 'typealias',
  'typeof', 'val', 'var', 'when', 'while', 'by', 'catch', 'constructor', 'delegate', 'dynamic',
  'field', 'file', 'finally', 'get', 'import', 'init', 'param', 'property', 'receiver', 'set',
  'setparam', 'where', 'abstract', 'actual', 'annotation', 'companion', 'const', 'crossinline',
  'data', 'enum', 'expect', 'external', 'final', 'infix', 'inline', 'inner', 'internal', 'lateinit',
  'noinline', 'open', 'operator', 'out', 'override', 'private', 'protected', 'public', 'reified',
  'sealed', 'suspend', 'tailrec', 'vararg'
])

/** escapes a keyword for Swift or Kotlin (both use backticks) */
export function escapeKeyword(name: string, keywords: Set<string>): string {
  return keywords.has(name) ? `\`${name}\`` : name
}

export interface NameScope {
  /** claims a unique identifier in this scope — colliding names get a numeric suffix */
  claim(name: string, label: string): string
}

/** separator '' appends bare numbers (swift/kotlin); '-' fits kebab-case (css) */
export function createNameScope(warnings: string[], context: string, separator = ''): NameScope {
  const used = new Set<string>()
  return {
    claim(name, label) {
      if (name === '') return name
      let candidate = name
      let n = 2
      while (used.has(candidate)) {
        candidate = `${name}${separator}${n}`
        warnings.push(`${context}: "${name}" collides with an earlier token — emitted as "${candidate}"`)
        n++
      }
      used.add(candidate)
      return candidate
    }
  }
}

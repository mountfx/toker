import type { SchemaCollection, SchemaDefinition, SchemaValue } from './schema-definition'
import type { TokenTree, TokenValue } from './types'
import shadcnDefinition from '../schema/shadcn.schema.json'

export interface ConstructData {
  /** scheme name → step values, positionally paired with the definition's steps */
  schemes: Record<string, string[]>
  /** role → scheme name, binding the `{role}` path templates */
  roles: Record<string, string>
}

export interface ConstructResult {
  tree: TokenTree
  issues: string[]
}

type Node = { [key: string]: unknown }

const TYPE_KEYWORDS = new Set(['color', 'number', 'string', 'boolean'])
const ROLE_TEMPLATE = /\{([^}]+)\}/g
const HEX_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/

function isRef(value: unknown): value is { $ref: string } {
  return typeof value === 'object' && value !== null && '$ref' in value
}

function isTypeKeyword(value: unknown): value is string {
  return typeof value === 'string' && TYPE_KEYWORDS.has(value)
}

function isModeMap(value: unknown): value is Record<string, SchemaValue> {
  return typeof value === 'object' && value !== null && !('$ref' in value) && !Array.isArray(value)
}

function resolveRoleTemplates(path: string, roles: Record<string, string>): string {
  return path.replace(ROLE_TEMPLATE, (_, role: string) => roles[role] ?? `{${role}}`)
}

function referencedRoles(value: SchemaValue, roles: Set<string>): void {
  if (typeof value !== 'object' || value === null) return
  if ('$ref' in value) {
    for (const match of (value.$ref as string).matchAll(ROLE_TEMPLATE)) {
      roles.add(match[1])
    }
    return
  }
  for (const inner of Object.values(value)) referencedRoles(inner as SchemaValue, roles)
}

export function construct(definition: SchemaDefinition, data: ConstructData): ConstructResult {
  const issues: string[] = []
  const tree: Node = {}

  const schemeNames = Object.keys(data.schemes)
  for (const scheme of schemeNames) {
    const values = data.schemes[scheme]
    for (const value of values) {
      if (typeof value !== 'string' || !HEX_RE.test(value)) {
        issues.push(`scheme "${scheme}" has a value that is not a 6- or 8-digit hex: ${JSON.stringify(value)}`)
      }
    }
  }

  const usedRoles = new Set<string>()
  for (const collection of Object.values(definition.collections)) {
    for (const [key, descriptor] of Object.entries(collection)) {
      if (key === 'modes' || key === 'schemes') continue
      referencedRoles(descriptor as SchemaValue, usedRoles)
    }
  }
  for (const role of usedRoles) {
    if (!(role in data.roles)) issues.push(`role "{${role}}" has no binding — add it to the roles`)
  }
  for (const [role, scheme] of Object.entries(data.roles)) {
    if (!(scheme in data.schemes)) {
      issues.push(`role "${role}" is bound to "${scheme}" — no such scheme in the color schemes`)
    }
  }

  function walkShape(node: Node, path: string[], collection: SchemaCollection, out: Node): void {
    for (const [key, descriptor] of Object.entries(node)) {
      const nextPath = [...path, key]
      const label = nextPath.join('/')
      if (typeof descriptor === 'string' && isTypeKeyword(descriptor)) {
        issues.push(`${label}: "${descriptor}" needs a value from project data — not supported by this data shape`)
        continue
      }
      if (isRef(descriptor)) {
        const unresolved = descriptor.$ref
        if (ROLE_TEMPLATE.test(unresolved)) {
          for (const match of unresolved.matchAll(ROLE_TEMPLATE)) {
            if (!(match[1] in data.roles)) {
              issues.push(`${label}: template {${match[1]}} has no binding`)
            }
          }
        }
        const resolved = resolveRoleTemplates(unresolved, data.roles)
        ;(out as Node)[key] = { $path: resolved }
        continue
      }
      if (isModeMap(descriptor)) {
        const keys = Object.keys(descriptor)
        // an object is a per-mode value map only when every key belongs to
        // the collection's modes — anything else is a nested group
        const allModes = keys.length > 0 && keys.every(k => collection.modes.includes(k))
        const nested: Node = {}
        walkShape(descriptor as Node, nextPath, collection, nested)
        ;(out as Node)[key] = nested
        continue
      }
      ;(out as Node)[key] = descriptor as TokenValue
    }
  }

  for (const [name, collection] of Object.entries(definition.collections)) {
    const node: Node = { modes: [...collection.modes] }
    if (collection.schemes) {
      const steps = collection.schemes.steps.map(String)
      if (schemeNames.length === 0) {
        issues.push('no color schemes provided')
      }
      for (const scheme of schemeNames) {
        const values = data.schemes[scheme]
        if (values.length !== steps.length) {
          issues.push(
            `scheme "${scheme}" has ${values.length} colors but the schema defines ${steps.length} steps — supply one value per step: [${steps.join(', ')}]`
          )
          continue
        }
        const group: Node = {}
        steps.forEach((step, i) => {
          group[step] = values[i]
        })
        node[scheme] = group
      }
    }
    const shape: Node = {}
    for (const [key, descriptor] of Object.entries(collection)) {
      if (key === 'modes' || key === 'schemes') continue
      shape[key] = descriptor
    }
    walkShape(shape, [name], collection, node)
    tree[name] = node
  }

  // validate that every produced reference resolves to an existing node
  function resolveNode(node: unknown, path: string[]): unknown {
    let current = node
    for (const segment of path) {
      if (typeof current !== 'object' || current === null) return undefined
      current = (current as Node)[segment]
      if (current === undefined) return undefined
    }
    return current
  }
  for (const [collectionName, collectionNode] of Object.entries(tree)) {
    void collectionName
    for (const [key, value] of Object.entries(collectionNode as Node)) {
      void key
      if (typeof value === 'object' && value !== null && '$path' in value) {
        if (resolveNode(tree, (value as { $path: string }).$path.split('/')) === undefined) {
          issues.push(`${collectionName}/${key}: reference "${(value as { $path: string }).$path}" resolves to nothing`)
        }
      }
    }
  }

  return { tree: tree as TokenTree, issues }
}

export function constructShadcn(data: ConstructData): ConstructResult {
  return construct(shadcnDefinition as unknown as SchemaDefinition, data)
}

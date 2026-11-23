/**
 * The v2 construct: materializes a schema definition plus project data into a
 * DTCG tree. Pure function, deterministic in declaration order. Scopes,
 * variants, families and parameterized axes replace the v1 wildcard engine;
 * references resolve against the finished tree; math expressions and color
 * ops evaluate to literals with their formula recorded as provenance.
 */
import { evaluateMath } from './expression'
import { hexToColor, isHex, mixOklab, adjustLightness, withAlpha, isColorValue, type Color } from './color'
import { isSchemaToken, parseDefinition, type SchemaDefinition, type SchemaFamily, type SchemaGroup, type SchemaOp, type SchemaToken } from './schema'
import { EXT_KEY, isAliasString, isModeMap, resolveNode, type Tree, type TreeAxis, type TreeGroup, type TreeToken } from './tree'

export interface ConstructData {
  /**
   * scheme name → step values, positionally paired with the family's steps.
   * when the family declares `variants`, each scheme supplies {variant: colors}.
   */
  schemes: Record<string, string[] | Record<string, string[]>>
  /** role → scheme name, binding the `{role}` placeholders */
  roles: Record<string, string>
}

export interface ConstructResult {
  tree: Tree
  issues: string[]
}

const META_KEYS = new Set(['version', 'name', 'description', 'roles'])
const HEX_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/
const PLACEHOLDER_RE = /\{([^{}.]+)\}/g

/** iterates the `{placeholder}` names in an alias/expression string */
function placeholdersIn(s: string): string[] {
  return [...s.matchAll(PLACEHOLDER_RE)].map(m => m[1])
}

interface Axis {
  name: string
  kind: 'closed' | 'data'
  values: string[]
}

interface Draft {
  $type?: string
  $value: unknown
  $description?: string
  $extensions?: Record<string, unknown>
}

function isDraft(node: unknown): node is Draft {
  return typeof node === 'object' && node !== null && '$value' in node
}

export function construct(input: unknown, data: ConstructData): ConstructResult {
  const issues: string[] = []
  const parsed = parseDefinition(input)
  if (!parsed.ok) return { tree: {}, issues: [parsed.issue] }
  const def = parsed.definition

  const schemeValues = Object.keys(data.schemes)
  const roleValues = Object.keys(data.roles)

  for (const [role, scheme] of Object.entries(data.roles)) {
    if (!(scheme in data.schemes)) {
      issues.push(`role "${role}" is bound to "${scheme}" — no such scheme in the color schemes`)
    }
  }

  // the one global check across scopes: an axis name must carry one value set
  const declaredAxes = new Map<string, string[]>()
  function declareAxis(name: string, values: string[], label: string): void {
    const known = declaredAxes.get(name)
    if (known && JSON.stringify(known) !== JSON.stringify(values)) {
      issues.push(`${label}: axis "${name}" is declared with different values elsewhere — [${known.join(', ')}] vs [${values.join(', ')}]`)
      return
    }
    declaredAxes.set(name, values)
  }

  const split = roleSplit(def)
  for (const role of split.required) {
    if (!(role in data.roles)) issues.push(`role "{${role}}" has no binding — add it to the roles`)
  }

  const tree: Tree = {}

  function colorToken(value: string, label: string): Draft {
    const draft: Draft = { $type: 'color', $value: value }
    if (isHex(value)) draft.$value = hexToColor(value)
    else issues.push(`${label}: palette value is not a 6- or 8-digit hex: ${JSON.stringify(value)}`)
    return draft
  }

  function validatePalette(label: string, values: string[], stepKeys: string[]): void {
    if (values.length !== stepKeys.length) {
      issues.push(
        `scheme "${label}" has ${values.length} colors but the schema defines ${stepKeys.length} steps — supply one value per step: [${stepKeys.join(', ')}]`
      )
    }
  }

  function buildCollection(name: string, group: SchemaGroup): void {
    const label = name
    if (group.$family) {
      issues.push(`${label}: a family cannot be a top-level collection — nest it inside a group`)
      return
    }
    const scopeAxes: Axis[] = []
    for (const [axisName, spec] of Object.entries(group.$axes ?? {})) {
      let values: string[]
      if (spec === 'data') {
        if (axisName !== 'scheme' && axisName !== 'role') {
          issues.push(`${label}: unknown data axis "${axisName}" — "scheme" and "role" are the data axes`)
          continue
        }
        values = axisName === 'scheme' ? schemeValues : roleValues
        scopeAxes.push({ name: axisName, kind: 'data', values })
      } else {
        values = spec
        scopeAxes.push({ name: axisName, kind: 'closed', values })
      }
      declareAxis(axisName, values, label)
    }
    const modes = scopeAxes.length > 0 ? scopeAxes[0].values : ['Default']
    if (modes.length === 0) {
      issues.push(`${label}: the scope axis has no values — ${scopeAxes[0].kind === 'data' ? 'no data supplied' : 'no values declared'}`)
    }
    const axes: Record<string, TreeAxis> = {}
    scopeAxes.forEach((axis, i) => {
      axes[axis.name] = { encoding: i === 0 ? 'mode' : 'name', values: axis.values }
    })
    const ext: Record<string, unknown> = { modes }
    const node: TreeGroup = { $extensions: { [EXT_KEY]: ext } }
    if (group.$description) node.$description = group.$description
    const meta = { axes, hasAxes: () => Object.keys(axes).length > 0 }
    walkChildren(group, [name], node, { scopeAxes, fixedBindings: {}, meta })
    if (meta.hasAxes()) ext.axes = axes
    tree[name] = node
  }

  interface Meta {
    axes: Record<string, TreeAxis>
    hasAxes(): boolean
  }

  /** everything a token instantiation inherits from its position in the tree */
  interface Instantiation {
    scopeAxes: Axis[]
    fixedBindings: Record<string, string>
    meta: Meta
  }

  function walkChildren(
    group: SchemaGroup,
    path: string[],
    into: TreeGroup,
    inst: Instantiation
  ): void {
    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith('$')) continue
      const label = [...path, key].join('/')
      validateName(key, label)
      if (isSchemaToken(child)) {
        instantiateToken(key, child, path, into, inst)
      } else if (typeof child === 'object' && child !== null) {
        const childGroup = child as SchemaGroup
        if (childGroup.$axes) {
          issues.push(`${label}: scopes cannot nest — $axes belongs on a top-level collection`)
        }
        if (childGroup.$family) {
          expandFamily(key, childGroup.$family, path, into, inst)
          continue
        }
        const sub: TreeGroup = {}
        if (childGroup.$description) sub.$description = childGroup.$description
        walkChildren(childGroup, [...path, key], sub, inst)
        into[key] = sub
      }
    }
  }

  function validateName(name: string, label: string): void {
    if (name.startsWith('$') || /[{}.$/]/.test(name)) {
      issues.push(`${label}: token and group names must not start with "$" or contain { } . / — got "${name}"`)
    }
  }

  function instantiateToken(
    key: string,
    node: SchemaToken,
    path: string[],
    into: TreeGroup,
    inst: Instantiation
  ): void {
    const { scopeAxes, fixedBindings, meta } = inst
    const label = [...path, key].join('/')
    const variants = node.$variants
    const variantAxisName = variants !== undefined ? Object.keys(variants)[0] : undefined
    if (variants !== undefined && Object.keys(variants).length > 1) {
      issues.push(`${label}: $variants must cover exactly one axis`)
    }
    if (variants !== undefined) {
      for (const perValue of Object.values(variants)) {
        for (const variant of Object.values(perValue)) {
          if (variant.$variants) issues.push(`${label}: nested $variants are not supported — one axis per token`)
        }
      }
    }

    const localAxis: Axis | undefined =
      variantAxisName !== undefined && !scopeAxes.some(a => a.name === variantAxisName)
        ? { name: variantAxisName, kind: 'closed', values: Object.keys(variants![variantAxisName]) }
        : undefined
    if (localAxis) {
      declareAxis(localAxis.name, localAxis.values, label)
      const known = meta.axes[localAxis.name]
      if (known && JSON.stringify(known.values) !== JSON.stringify(localAxis.values)) {
        issues.push(`${label}: axis "${localAxis.name}" is declared with different values elsewhere`)
      }
      meta.axes[localAxis.name] = { encoding: 'name', values: localAxis.values }
    }

    const allAxes = [...scopeAxes, ...(localAxis !== undefined ? [localAxis] : [])]
    const modeAxis = scopeAxes[0]
    const modeValues: Array<string | undefined> = modeAxis !== undefined ? modeAxis.values : [undefined]
    const suffixAxes = allAxes.filter(a => a !== modeAxis)

    if (variantAxisName !== undefined) {
      const axis = allAxes.find(a => a.name === variantAxisName)
      if (axis !== undefined && axis !== localAxis) {
        // a mapped scope axis must cover its values exactly
        const keys = Object.keys(variants![variantAxisName]).sort()
        const wanted = [...axis.values].sort()
        const missing = wanted.filter(v => !keys.includes(v))
        const extra = keys.filter(k => !wanted.includes(k))
        if (missing.length > 0) issues.push(`${label}: $variants for axis "${axis.name}" are missing values: ${missing.join(', ')}`)
        if (extra.length > 0) issues.push(`${label}: $variants for axis "${axis.name}" declare unknown values: ${extra.join(', ')}`)
      }
    }

    const suffixCombos = cartesian(suffixAxes.map(a => a.values))
    if (suffixCombos.length === 0) suffixCombos.push([])
    const results = new Map<string, Map<string, Draft>>()

    for (const modeValue of modeValues) {
      for (const combo of suffixCombos) {
        const current: Record<string, string> = { ...fixedBindings }
        if (modeAxis !== undefined && modeValue !== undefined) current[modeAxis.name] = modeValue
        combo.forEach((value, i) => {
          current[suffixAxes[i].name] = value
        })
        let picked: SchemaToken = node
        if (variantAxisName !== undefined) {
          picked = variants![variantAxisName][current[variantAxisName]]
          if (picked === undefined) continue // coverage issues already reported
        }
        const suffixKey = combo.join('-')
        let bucket = results.get(suffixKey)
        if (!bucket) {
          bucket = new Map()
          results.set(suffixKey, bucket)
        }
        bucket.set(modeValue ?? '', instantiateNode(picked, current, label))
      }
    }

    for (const [suffixKey, modeMap] of results) {
      const name = suffixKey !== '' ? `${key}-${suffixKey}` : key
      const entries = [...modeMap.entries()]
      const signature = (d: Draft) => JSON.stringify({ $type: d.$type, $value: d.$value })
      const collapsed =
        entries.length === 1 || entries.every(([, d]) => signature(d) === signature(entries[0][1]))
      if (collapsed) {
        into[name] = finalize(entries[0][1])
      } else {
        const group: TreeGroup = { $extensions: { [EXT_KEY]: { modeMap: true } } }
        for (const [modeValue, draft] of entries) {
          group[modeValue] = finalize(draft)
        }
        into[name] = group
      }
    }
  }

  /** deep-clones a value node with `{placeholder}` substitution in strings and op args */
  function instantiateNode(node: SchemaToken, current: Record<string, string>, label: string): Draft {
    const draft: Draft = { $value: substituteValue(node.$value, current, label) }
    if (node.$type !== undefined) draft.$type = node.$type
    if (node.$description !== undefined) draft.$description = node.$description
    return draft
  }

  function substituteValue(value: unknown, current: Record<string, string>, label: string): unknown {
    if (typeof value === 'string') {
      return value.replace(PLACEHOLDER_RE, (_, name: string) => resolvePlaceholder(name, current, label) ?? `{${name}}`)
    }
    if (typeof value === 'object' && value !== null) {
      if ('$op' in value) {
        const op = value as SchemaOp
        const out: Record<string, unknown> = { $op: op.$op }
        for (const [k, v] of Object.entries(op)) {
          if (k !== '$op') out[k] = substituteValue(v, current, label)
        }
        return out
      }
      return JSON.parse(JSON.stringify(value))
    }
    return value
  }

  function resolvePlaceholder(name: string, current: Record<string, string>, label: string): string | undefined {
    if (current[name] !== undefined) return current[name]
    if (name === 'scheme' && current['role'] !== undefined) {
      const scheme = data.roles[current['role']]
      if (scheme === undefined) {
        issues.push(`${label}: role "${current['role']}" has no binding`)
        return undefined
      }
      return scheme
    }
    if (data.roles[name] !== undefined) return data.roles[name]
    return undefined
  }

  function expandFamily(
    key: string,
    family: SchemaFamily,
    path: string[],
    into: TreeGroup,
    inst: Instantiation
  ): void {
    const { scopeAxes, fixedBindings, meta } = inst
    const label = [...path, key].join('/')
    const dimension = family.axis
    if (dimension !== 'scheme' && dimension !== 'role') {
      issues.push(`${label}: unknown data axis "${dimension}" — "scheme" and "role" are the data axes`)
      return
    }
    const values = dimension === 'scheme' ? schemeValues : roleValues
    if (values.length === 0) {
      issues.push(
        dimension === 'scheme'
          ? 'no color schemes provided'
          : `${label}: no roles bound — map at least one role to generate the family`
      )
      return
    }
    if ('steps' in family) {
      if (dimension !== 'scheme') {
        issues.push(`${label}: palette families expand the "scheme" axis, not "${dimension}"`)
        return
      }
      const stepKeys = [...family.steps, ...(family.alphaSteps ?? [])].map(String)
      for (const scheme of values) {
        const supplied = data.schemes[scheme]
        if (family.variants !== undefined) {
          if (!Array.isArray(supplied) && typeof supplied === 'object' && supplied !== null) {
            for (const variant of family.variants) {
              const palette = (supplied as Record<string, string[]>)[variant]
              if (palette === undefined) {
                issues.push(`scheme "${scheme}" is missing the "${variant}" palette`)
                continue
              }
              validatePalette(`${scheme} (${variant})`, palette, stepKeys)
              into[`${scheme}-${variant}`] = groupFrom(stepKeys, palette, [...path, scheme])
            }
            continue
          }
          issues.push(`scheme "${scheme}" must supply one palette per variant — {${family.variants.join(', ')}}`)
          continue
        }
        if (!Array.isArray(supplied)) {
          issues.push(`scheme "${scheme}" must be an array of colors`)
          continue
        }
        validatePalette(scheme, supplied, stepKeys)
        into[scheme] = groupFrom(stepKeys, supplied, [...path, scheme])
      }
      return
    }
    // token-set form
    for (const value of values) {
      const group: TreeGroup = {}
      for (const [name, tokenNode] of Object.entries(family.tokens)) {
        instantiateToken(name, tokenNode, [...path, value], group, {
          ...inst,
          fixedBindings: { ...fixedBindings, [dimension]: value }
        })
      }
      into[value] = group
    }
  }

  function groupFrom(stepKeys: string[], values: string[], path: string[]): TreeGroup {
    const group: TreeGroup = {}
    stepKeys.forEach((step, i) => {
      const value = values[i]
      if (value === undefined) return
      group[step] = finalize(colorToken(value, [...path, step].join('/')))
    })
    return group
  }

  for (const [name, child] of Object.entries(def)) {
    if (META_KEYS.has(name)) continue
    if (typeof child === 'object' && child !== null) {
      buildCollection(name, child as SchemaGroup)
    }
  }

  // ---- phase 2: references, expressions, color ops, types ----

  function walkTokens(group: TreeGroup, path: string[], visit: (token: TreeToken, path: string[]) => void): void {
    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith('$')) continue
      const childPath = [...path, key]
      if (isDraft(child)) visit(child as TreeToken, childPath)
      else if (typeof child === 'object' && child !== null) walkTokens(child as TreeGroup, childPath, visit)
    }
  }

  type AliasFollow =
    | { kind: 'token'; token: TreeToken }
    | { kind: 'cycle'; at: string }
    | { kind: 'missing'; at: string }
    | { kind: 'group'; at: string }

  /** follows alias chains to the final literal token, reporting why a chain breaks */
  function followAlias(dotPath: string, seen: Set<string>): AliasFollow {
    if (seen.has(dotPath)) return { kind: 'cycle', at: dotPath }
    seen.add(dotPath)
    const node = resolveNode(tree, dotPath.split('.'))
    if (node === undefined) return { kind: 'missing', at: dotPath }
    if (!isDraft(node)) return { kind: 'group', at: dotPath }
    if (typeof node.$value === 'string' && isAliasString(node.$value)) {
      return followAlias(node.$value.slice(1, -1), seen)
    }
    return { kind: 'token', token: node as TreeToken }
  }

  function resolveNumeric(dotPath: string): { value: number; unit?: string } | undefined {
    const followed = followAlias(dotPath, new Set())
    if (followed.kind !== 'token') return undefined
    const token = followed.token
    const value = token.$value
    if (typeof value === 'number') return { value }
    if (typeof value === 'object' && value !== null && 'unit' in value) {
      return { value: (value as { value: number }).value, unit: (value as { unit: string }).unit }
    }
    return undefined
  }

  function resolveColor(dotPath: string): Color | undefined {
    const followed = followAlias(dotPath, new Set())
    if (followed.kind !== 'token') return undefined
    const token = followed.token
    const value = token.$value
    if (typeof value === 'object' && value !== null && 'colorSpace' in value) {
      return value as Color
    }
    return undefined
  }

  for (const [collectionName, collection] of Object.entries(tree)) {
    walkTokens(collection, [collectionName], (token, path) => {
      const label = path.join('/')

      // math expressions — only on dimension/number tokens; other strings are literals
      if (
        typeof token.$value === 'string' &&
        !isAliasString(token.$value) &&
        token.$value.startsWith('{') &&
        (token.$type === undefined || token.$type === 'dimension' || token.$type === 'number')
      ) {
        const expr = token.$value
        const result = evaluateMath(expr, ref => resolveNumeric(ref))
        if (!result.ok) {
          issues.push(`${label}: ${result.issue}`)
        } else if (token.$type === 'dimension' || (token.$type === undefined && result.unit !== undefined)) {
          if (result.unit === undefined) {
            issues.push(`${label}: expression has no unit — a dimension needs px or rem: ${expr}`)
          } else {
            token.$value = { value: result.value, unit: result.unit === 'rem' ? 'rem' : 'px' }
            setExtension(token, { formula: expr })
          }
        } else if (token.$type === 'number' || token.$type === undefined) {
          token.$value = result.value
          setExtension(token, { formula: expr })
        } else {
          issues.push(`${label}: math expressions are only valid on dimension and number tokens — ${label} is "${token.$type}"`)
        }
        return
      }

      // color operations
      if (typeof token.$value === 'object' && token.$value !== null && '$op' in (token.$value as unknown as Record<string, unknown>)) {
        const op = token.$value as unknown as SchemaOp
        const evaluated = evaluateOp(op, label)
        if (evaluated === undefined) {
          issues.push(`${label}: color op "${op.$op}" could not be evaluated`)
        } else {
          token.$value = evaluated
          token.$type = token.$type ?? 'color'
          setExtension(token, { colorOp: op as unknown as Record<string, unknown> })
        }
      }
    })
  }

  function colorArg(value: unknown, label: string, what: string): Color | undefined {
    if (typeof value === 'string' && isAliasString(value)) {
      const color = resolveColor(value.slice(1, -1))
      if (color === undefined) issues.push(`${label}: color op ${what} "${value}" does not resolve to a color`)
      return color
    }
    if (typeof value === 'object' && value !== null && 'colorSpace' in value) return value as Color
    if (isHex(value)) return hexToColor(value as string)
    issues.push(`${label}: color op ${what} is not a color`)
    return undefined
  }

  function numericArg(value: unknown, label: string, what: string): number | undefined {
    if (typeof value === 'number') return value
    if (typeof value === 'string' && isAliasString(value)) {
      const n = resolveNumeric(value.slice(1, -1))
      if (n === undefined) issues.push(`${label}: color op ${what} "${value}" does not resolve to a number`)
      return n?.value
    }
    issues.push(`${label}: color op ${what} is not a number`)
    return undefined
  }

  function evaluateOp(op: SchemaOp, label: string): Color | undefined {
    switch (op.$op) {
      case 'mix': {
        const a = colorArg(op.a, label, 'a')
        const b = colorArg(op.b, label, 'b')
        const t = numericArg(op.t, label, 't')
        if (a === undefined || b === undefined || t === undefined) return undefined
        return mixOklab(a, b, t)
      }
      case 'darken':
      case 'lighten': {
        const color = colorArg(op.color, label, 'color')
        const amount = numericArg(op.amount, label, 'amount')
        if (color === undefined || amount === undefined) return undefined
        return adjustLightness(color, op.$op === 'darken' ? -amount : amount)
      }
      case 'alpha': {
        const color = colorArg(op.color, label, 'color')
        const amount = numericArg(op.amount, label, 'amount')
        if (color === undefined || amount === undefined) return undefined
        return withAlpha(color, amount)
      }
      default:
        issues.push(`${label}: unknown color op "${(op as { $op: string }).$op}"`)
        return undefined
    }
  }

  // alias validation + explicit types on every token
  for (const [collectionName, collection] of Object.entries(tree)) {
    walkTokens(collection, [collectionName], (token, path) => {
      const label = path.join('/')
      if (typeof token.$value === 'string' && isAliasString(token.$value)) {
        const dotPath = token.$value.slice(1, -1)
        const node = resolveNode(tree, dotPath.split('.'))
        if (node === undefined) {
          issues.push(`${label}: reference "${token.$value}" resolves to nothing`)
        } else if (isDraft(node)) {
          const followed = followAlias(dotPath, new Set())
          if (followed.kind === 'cycle') {
            issues.push(`${label}: circular reference at "${token.$value}"`)
          } else if (followed.kind === 'missing') {
            issues.push(`${label}: reference "${token.$value}" resolves to nothing`)
          } else if (followed.kind === 'group') {
            issues.push(`${label}: reference "${token.$value}" resolves to a group, not a token`)
          } else if (token.$type === undefined) {
            token.$type = followed.token.$type ?? inferType(followed.token.$value)
          }
        } else if (isModeMap(node)) {
          // a figma alias may target a per-mode variable — it resolves per the
          // target collection's modes; the type comes from the mapped values
          if (token.$type === undefined) {
            for (const child of Object.values(node as Record<string, unknown>)) {
              if (isDraft(child)) {
                token.$type = (child as TreeToken).$type ?? inferType((child as TreeToken).$value)
                break
              }
            }
          }
        } else {
          issues.push(`${label}: reference "${token.$value}" resolves to a group, not a token`)
        }
      }
      token.$type = token.$type ?? inferType(token.$value)
      if (token.$type === 'dimension' && typeof token.$value === 'number') {
        issues.push(`${label}: a dimension value needs a unit — use { "value": n, "unit": "px" | "rem" }`)
      }
    })
  }

  function inferType(value: unknown): string {
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number') return 'number'
    if (typeof value === 'boolean') return 'boolean'
    if (Array.isArray(value)) return 'fontFamily'
    if (typeof value === 'object' && value !== null) {
      if ('colorSpace' in value) return 'color'
      if ('unit' in value) return 'dimension'
    }
    return 'string'
  }

  return { tree, issues }
}

function setExtension(token: TreeToken, patch: Record<string, unknown>): void {
  const box = (token.$extensions ?? {})
  const ext = (box[EXT_KEY] as Record<string, unknown> | undefined) ?? {}
  token.$extensions = { ...box, [EXT_KEY]: { ...ext, ...patch } }
}

function finalize(draft: Draft): TreeToken {
  // $type may stay open here — the type pass assigns every token an explicit type
  const token = { $type: draft.$type, $value: draft.$value } as unknown as TreeToken
  if (draft.$description !== undefined) token.$description = draft.$description
  if (draft.$extensions !== undefined) token.$extensions = draft.$extensions as TreeToken['$extensions']
  return token
}

function cartesian(values: string[][]): string[][] {
  return values.reduce<string[][]>(
    (acc, values) => acc.flatMap(prefix => values.map(value => [...prefix, value])),
    [[]]
  )
}

/** the roles the definition requires: `{name}` placeholders outside data contexts */
interface RoleCtx {
  axes: Set<string>
  roleFamily: boolean
}

export function roleSplit(
  definition: SchemaDefinition
): { required: string[]; optional: string[] } {
  const required = new Set<string>()
  const declared = definition.roles ?? []

  function visitNode(node: SchemaToken, ctx: RoleCtx): void {
    if (typeof node.$value === 'string') {
      for (const name of placeholdersIn(node.$value)) {
        if (ctx.axes.has(name)) continue
        if (ctx.roleFamily && (name === 'role' || name === 'scheme')) continue
        required.add(name)
      }
    }
    if (typeof node.$value === 'object' && node.$value !== null && '$op' in node.$value) {
      for (const value of Object.values(node.$value as Record<string, unknown>)) {
        if (typeof value === 'string') visitString(value, ctx)
      }
    }
    for (const perValue of Object.values(node.$variants ?? {})) {
      for (const variant of Object.values(perValue)) visitNode(variant, ctx)
    }
  }

  function visitString(s: string, ctx: RoleCtx): void {
    for (const name of placeholdersIn(s)) {
      if (ctx.axes.has(name)) continue
      if (ctx.roleFamily && (name === 'role' || name === 'scheme')) continue
      required.add(name)
    }
  }

  function visitGroup(group: SchemaGroup, ctx: RoleCtx): void {
    const axes = new Set(ctx.axes)
    for (const axisName of Object.keys(group.$axes ?? {})) axes.add(axisName)
    if (group.$family !== undefined && 'tokens' in group.$family) {
      // the family's own data axis drives {role}/{scheme} — never a required role
      const familyCtx: RoleCtx = { axes: new Set([...axes, group.$family.axis]), roleFamily: group.$family.axis === 'role' }
      for (const token of Object.values(group.$family.tokens)) visitNode(token, familyCtx)
    }
    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith('$')) continue
      if (isSchemaToken(child)) visitNode(child, { axes, roleFamily: false })
      else if (typeof child === 'object' && child !== null) visitGroup(child as SchemaGroup, { axes, roleFamily: false })
    }
  }

  for (const [name, child] of Object.entries(definition)) {
    if (META_KEYS.has(name)) continue
    if (typeof child === 'object' && child !== null) {
      visitGroup(child as SchemaGroup, { axes: new Set(), roleFamily: false })
    }
  }

  const optional = declared.filter(role => !required.has(role))
  return { required: [...required].sort(), optional: [...new Set(optional)].sort() }
}


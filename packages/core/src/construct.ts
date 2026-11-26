import { hexToColor, mixOklab, adjustLightness, withAlpha, isHexColor, type Color, isColorValue } from './color.ts'
import { Parser } from 'expr-eval'
import { deepClone } from './clone.ts'
import { parseAlias, SCALE_ROLES } from './token.ts'

/** the project's data — the closed input model (§0 rule 10): the construct
 *  supplies values, never structure */
export interface ConstructData {
  /** scheme name → palette colors, one per declared step (or one array per
   *  variant when the profile declares `palette.variants`) */
  schemes: Record<string, string[]>
  /** role name → the scheme that role binds to — `{role}` placeholders and
   *  family templates resolve against these */
  roles: Record<string, string>
}

/** the construct's result: the resolver document (the interchange) plus
 *  every issue — empty issues means the document is clean */
export interface ConstructResult {
  document: Record<string, unknown>
  issues: string[]
}

const PLACEHOLDER_RE = /\{([^{}.]+)\}/g

/**
 * `construct(schema, data)` — the interpreter (§2): turns a schema (a DTCG
 * document with `{placeholder}`s and a `dev.toker` profile) plus the
 * project's data into the resolver document — the interchange, what
 * `tokens.json` is.
 *
 * 1. **Palette fill** — generates one token group per data scheme into the
 *    profile's target set
 * 2. **Context expansion** — `{axis}` context keys expand to one context per
 *    data value
 * 3. **Role binding** — `{role}` placeholders resolve to the bound scheme;
 *    family templates generate per-role groups
 * 4. **Derivations bake** — math expressions and color ops evaluate to
 *    concrete values (documents never carry formulas)
 *
 * Pure: `schema` and `data` are never mutated. A broken schema or data
 * produces *issues* on the result — never a partially-broken document and
 * never a throw.
 *
 * @param schema — the authoring artifact: DTCG document + `dev.toker` profile
 * @param data — the closed input model: `{ schemes, roles }`
 * @returns the resolver document plus every issue (empty issues = clean)
 */
export function construct(schema: Record<string, unknown>, data: ConstructData): ConstructResult {
  const issues: string[] = []
  const doc = deepClone(schema)

  const profile = readProfile(doc)
  const paletteProfile = profile.palette as
    | { set?: string; steps?: Array<string | number>; alphaSteps?: Array<string | number>; variants?: string[] }
    | undefined
  const stepKeys = (paletteProfile?.steps ?? []).map(String)

  // ---- 1. fill the palette set from project data ----
  const sets = (doc.sets ?? {}) as Record<string, { sources?: unknown[] }>
  if (paletteProfile !== undefined) {
    // the target set is schema-declared (default "palette") — the construct
    // holds no opinion about document structure
    const paletteSetName = paletteProfile.set ?? 'palette'
    const paletteSet = sets[paletteSetName]
    if (paletteSet === undefined) {
      issues.push(`palette generation targets set "${paletteSetName}" — the schema declares no such set`)
    } else {
      // the schema's declared sources (static tokens like Color.base) survive —
      // generated scheme groups append as later sources (later wins in deepMerge)
      const staticSources = ((paletteSet.sources as Record<string, unknown>[] | undefined) ?? []).map(s => deepClone(s))
      const alphaSteps = (paletteProfile.alphaSteps ?? []).map(String)
      const variants = paletteProfile.variants
      const allSteps = [...stepKeys, ...alphaSteps]
      const paletteTokens: Record<string, unknown> = {}
      for (const [schemeName, palette] of Object.entries(data.schemes)) {
        if (variants !== undefined && variants.length > 0) {
          // per-variant palettes: the data supplies {variant: colors} per scheme
          if (Array.isArray(palette) || typeof palette !== 'object' || palette === null) {
            issues.push(`scheme "${schemeName}" must supply one palette per variant — {${variants.join(', ')}}`)
            continue
          }
          for (const variant of variants) {
            const values = (palette as Record<string, string[]>)[variant]
            if (!values) {
              issues.push(`scheme "${schemeName}" is missing the "${variant}" palette`)
              continue
            }
            if (values.length < allSteps.length) {
              issues.push(`scheme "${schemeName}" (${variant}) has ${values.length} colors but the schema declares ${allSteps.length} steps`)
            }
            const group: Record<string, unknown> = {}
            allSteps.forEach((step, i) => {
              const hex = values[i]
              if (hex === undefined || !isHexColor(hex)) return
              group[step] = { $type: 'color', $value: hexToColor(hex) }
            })
            paletteTokens[`${schemeName}-${variant}`] = group
          }
        } else {
          if (!Array.isArray(palette)) {
            issues.push(`scheme "${schemeName}" must be an array of colors`)
            continue
          }
          if (palette.length < allSteps.length) {
            issues.push(`scheme "${schemeName}" has ${palette.length} colors but the schema declares ${allSteps.length} steps`)
          }
          const group: Record<string, unknown> = {}
          allSteps.forEach((step, i) => {
            const hex = palette[i]
            if (hex === undefined) return
            if (!isHexColor(hex)) {
              issues.push(`scheme "${schemeName}" step "${step}": not a 6/8-digit hex — ${JSON.stringify(hex)}`)
              return
            }
            group[step] = { $type: 'color', $value: hexToColor(hex) }
          })
          paletteTokens[schemeName] = group
        }
      }
      paletteSet.sources = [...staticSources, { Color: paletteTokens }]
    }
  }

  // ---- 1b. generate role families into the theme modifier's contexts ----
  const families = profile.families as Array<{
    axis: string
    modifier?: string
    tokens: Record<string, Record<string, { $value: string }>>
  }> | undefined
  if (families !== undefined) {
    const modifiers = (doc.modifiers ?? {}) as Record<string, { contexts?: Record<string, Record<string, unknown>[]> }>
    for (const family of families) {
      // the declared axis must match what the construct generates — a
      // schema declaring anything else must not silently get role families
      if (family.axis !== 'role') {
        issues.push(`family axis "${family.axis}" is not supported — families generate over role bindings (axis "role")`)
        continue
      }
      // the target modifier is schema-declared (default "theme") — the
      // variant key of a family token selects that modifier's context by name
      const modifierName = family.modifier ?? 'theme'
      const target = modifiers[modifierName]
      if (target?.contexts === undefined) {
        issues.push(`family generation targets modifier "${modifierName}" — the schema declares no such modifier with contexts`)
        continue
      }
      for (const [roleName, boundScheme] of Object.entries(data.roles)) {
        for (const [tokenName, variants] of Object.entries(family.tokens)) {
          for (const [variant, expr] of Object.entries(variants)) {
            const resolved = expr.$value.replace(
              PLACEHOLDER_RE,
              (_, name: string) => (name === 'scheme' ? boundScheme : name)
            )
            const context = target.contexts[variant]
            if (context === undefined) {
              issues.push(`family token "${tokenName}" (${variant}): the "${modifierName}" modifier has no "${variant}" context`)
              continue
            }
            // the family tokens go into the LAST source of the context
            const contextSource = context[context.length - 1] as Record<string, unknown>
            if (contextSource[roleName] === undefined) contextSource[roleName] = {}
            const value = isHexColor(resolved) ? hexToColor(resolved) : resolved
            ;(contextSource[roleName] as Record<string, unknown>)[tokenName] = {
              $type: 'color',
              $value: value
            }
          }
        }
      }
    }
  }

  // ---- 2. expand context-key placeholders ({scheme} → one context per scheme) ----
  const modifiers = (doc.modifiers ?? {}) as Record<string, {
    description?: string
    contexts: Record<string, Record<string, unknown>[]>
    default?: string
  }>
  for (const [modName, modifier] of Object.entries(modifiers)) {
    for (const [contextKey, sources] of Object.entries(modifier.contexts)) {
      const placeholderMatch = contextKey.match(/^\{([^{}.]+)\}$/)
      if (placeholderMatch === null) continue
      const axisName = placeholderMatch[1]
      // expand: one context per data value of this axis
      const axisValues = axisName === 'scheme'
        ? Object.keys(data.schemes)
        : axisName === 'role'
          ? Object.keys(data.roles)
          : undefined
      if (axisValues === undefined) {
        issues.push(`${modName}: unknown context placeholder axis "{${axisName}}"`)
        continue
      }
      delete modifier.contexts[contextKey]
      for (const value of axisValues) {
        const resolved = resolvePlaceholdersInSources(sources, { [axisName]: value }, `${modName}/${value}`, issues)
        modifier.contexts[value] = resolved
      }
    }
  }
  // a modifier is a mode switch — the resolver spec requires at least two
  // contexts; a single-context expansion cannot be imported or resolved
  for (const [modName, modifier] of Object.entries(modifiers)) {
    const count = Object.keys(modifier.contexts).length
    if (count < 2) {
      issues.push(`modifier "${modName}" has ${count} context${count === 1 ? '' : 's'} — a modifier must offer at least two contexts (DTCG resolver); add more data values or drop the modifier`)
    }
  }

  // ---- 2b. validate the profile's scales declaration (§1.1) ----
  const scales = (profile.scales as Record<string, unknown> | undefined) ?? {}
  const knownRoles = new Set<string>(SCALE_ROLES)
  const resolveInSet = (sources: unknown[], segments: string[]): boolean => {
    let nodes = sources as Record<string, unknown>[]
    for (const segment of segments) {
      const next: Record<string, unknown>[] = []
      for (const node of nodes) {
        const child = node[segment]
        if (child === undefined || typeof child !== 'object' || Array.isArray(child)) continue
        next.push(child as Record<string, unknown>)
      }
      if (next.length === 0) return false
      nodes = next
    }
    return true
  }
  for (const [path, role] of Object.entries(scales)) {
    if (typeof role !== 'string' || !knownRoles.has(role)) {
      issues.push(`scales.${path}: unknown scale role ${JSON.stringify(role)} — expected one of ${[...knownRoles].join(', ')}`)
      continue
    }
    const dot = path.indexOf('.')
    const qualifier = dot === -1 ? path : path.slice(0, dot)
    const rest = dot === -1 ? [] : path.slice(dot + 1).split('.')
    const set = ((doc.sets ?? {}) as Record<string, { sources?: unknown[] }>)[qualifier]
    const modifier = ((doc.modifiers ?? {}) as Record<string, { contexts?: Record<string, unknown[]> }>)[qualifier]
    if (set !== undefined && Array.isArray(set.sources)) {
      if (!resolveInSet(set.sources, rest)) {
        issues.push(`scales.${path}: the path does not resolve in set "${qualifier}"`)
      }
      continue
    }
    if (modifier !== undefined && modifier.contexts !== undefined) {
      // a scale may live in a modifier — its group must resolve in at least
      // one declared context (per-context factoring handles the rest)
      const resolvesSomewhere = Object.values(modifier.contexts).some(sources => resolveInSet(sources ?? [], rest))
      if (!resolvesSomewhere) {
        issues.push(`scales.${path}: the path does not resolve in modifier "${qualifier}"`)
      }
      continue
    }
    issues.push(`scales.${path}: "${qualifier}" is not a declared set or modifier`)
  }

  // ---- 3. resolve {role} placeholders → concrete scheme names ----
  resolveRoles(doc, data.roles, issues)

  // ---- 4. evaluate derivations (math + color ops) across the whole document ----
  // build a semantic-path index for reference resolution — aliases reference
  // the RESOLVED flat structure, so tokens index by their bare source path
  const refIndex = new Map<string, unknown>()
  for (const set of Object.values(sets)) {
    if (!set.sources) continue
    for (const source of set.sources) {
      indexTokens(source as Record<string, unknown>, [], refIndex)
    }
  }
  const ctx = { doc, issues, refIndex }
  walkAndEvaluate(doc, ctx, '')

  return { document: doc, issues }
}

// ---- internal types ----

interface Ctx { doc: Record<string, unknown>; issues: string[]; refIndex: Map<string, unknown> }

/** collects the flat paths of every token in a source group, for the
 *  derivation reference index — $root tokens included (format §6.2) */
function indexTokens(node: Record<string, unknown>, path: string[], index: Map<string, unknown>): void {
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('$') && key !== '$root') continue
    const token = value as Record<string, unknown>
    if (typeof token !== 'object' || token === null) continue
    if ('$value' in token) {
      index.set([...path, key].join('.'), token.$value)
      continue
    }
    indexTokens(token, [...path, key], index)
  }
}

function readProfile(doc: Record<string, unknown>): Record<string, unknown> {
  const ext = doc.$extensions as Record<string, Record<string, unknown>> | undefined
  return ext?.['dev.toker'] ?? {}
}

// ---- role placeholder resolution ----

/** resolves {axis} placeholders in source objects against a single binding */
function resolvePlaceholdersInSources(
  sources: Record<string, unknown>[],
  bindings: Record<string, string>,
  label: string,
  issues: string[]
): Record<string, unknown>[] {
  return sources.map(source => resolvePlaceholdersDeep(source, bindings, label, issues))
}

function resolvePlaceholdersDeep(
  node: Record<string, unknown>,
  bindings: Record<string, string>,
  label: string,
  issues: string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    // resolve placeholders in $value strings (where token values live)
    if (key === '$value' && typeof value === 'string') {
      out[key] = value.replace(PLACEHOLDER_RE, (_, name: string) => {
        const scheme = bindings[name]
        if (scheme === undefined) {
          issues.push(`${label}: placeholder {${name}} has no binding`)
          return `{${name}}`
        }
        return scheme
      })
      continue
    }
    if (key.startsWith('$')) {
      out[key] = value
      continue
    }
    const resolvedKey = key.replace(PLACEHOLDER_RE, (_, name: string) => bindings[name] ?? `{${name}}`)
    if (typeof value === 'string') {
      out[resolvedKey] = value.replace(PLACEHOLDER_RE, (_, name: string) => {
        const scheme = bindings[name]
        if (scheme === undefined) {
          issues.push(`${label}: placeholder {${name}} has no binding`)
          return `{${name}}`
        }
        return scheme
      })
    } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      out[resolvedKey] = resolvePlaceholdersDeep(value as Record<string, unknown>, bindings, label, issues)
    } else {
      out[resolvedKey] = value
    }
  }
  return out
}

function resolveRoles(node: Record<string, unknown>, bindings: Record<string, string>, issues: string[]): void {
  const declaredRoles = new Set(Object.keys(bindings))
  resolveRolesInner(node, bindings, declaredRoles, issues)
}

function resolveRolesInner(node: Record<string, unknown>, bindings: Record<string, string>, declaredRoles: Set<string>, issues: string[]): void {
  // resolve $value strings on token objects — only {role} placeholders matching declared roles
  if (typeof node.$value === 'string') {
    node.$value = node.$value.replace(PLACEHOLDER_RE, (_, name: string) => {
      if (!declaredRoles.has(name)) return `{${name}}` // not a role placeholder — leave as-is (alias, etc.)
      const scheme = bindings[name]
      if (scheme === undefined) {
        issues.push(`placeholder {${name}} has no role binding`)
        return `{${name}}`
      }
      return scheme
    })
  }
  for (const [key, value] of Object.entries(node)) {
    // $root is a reserved token name (format §6.2) — its subtree resolves too
    if ((key.startsWith('$') && key !== '$root') || key === 'description') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'object' && item !== null) {
          resolveRolesInner(item as unknown as Record<string, unknown>, bindings, declaredRoles, issues)
        }
      }
    } else if (typeof value === 'object' && value !== null) {
      resolveRolesInner(value as Record<string, unknown>, bindings, declaredRoles, issues)
    }
  }
}

// ---- derivation evaluation (math expressions + color ops) ----

function walkAndEvaluate(node: Record<string, unknown>, ctx: Ctx, path: string): void {
  // evaluate $value derivations on token objects (math and color ops);
  // plain hex strings normalize to DTCG color objects
  if (typeof node.$value === 'string') {
    if (parseAlias(node.$value) === undefined && node.$value.includes('{')) {
      const result = evalMath(node.$value, ctx, path)
      if (result !== undefined) node.$value = result
    } else if (isHexColor(node.$value)) {
      node.$value = hexToColor(node.$value)
    }
  } else if (typeof node.$value === 'object' && node.$value !== null && '$op' in (node.$value as Record<string, unknown>)) {
    const op = node.$value as unknown as Record<string, unknown>
    const result = evalColorOpValue(op, ctx, path)
    if (result !== undefined) node.$value = result
  }
  for (const [key, value] of Object.entries(node)) {
    // $root is a reserved token name (format §6.2) — its subtree evaluates too
    if ((key.startsWith('$') && key !== '$root') || key === 'description') continue
    const childPath = path ? `${path}.${key}` : key
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (typeof value[i] === 'object' && value[i] !== null) {
          walkAndEvaluate(value[i] as Record<string, unknown>, ctx, `${childPath}[${i}]`)
        }
      }
    } else if (typeof value === 'object' && value !== null) {
      walkAndEvaluate(value as Record<string, unknown>, ctx, childPath)
    }
  }
}

function evalMath(expr: string, ctx: Ctx, label: string): unknown {
  let failed = false
  const resolved = expr.replace(/\{([^{}]+)\}/g, (_, ref: string) => {
    const value = ctx.refIndex.get(ref)
    if (value === undefined) {
      ctx.issues.push(`${label}: reference "{${ref}}" does not resolve`)
      failed = true
      return '0'
    }
    if (typeof value === 'number') return String(value)
    if (typeof value === 'object' && value !== null && 'value' in value) return String((value as { value: number }).value)
    ctx.issues.push(`${label}: reference "{${ref}}" does not resolve to a number`)
    failed = true
    return '0'
  })
  if (failed) return undefined

  try {
    const result = new Parser().evaluate(resolved)
    if (typeof result !== 'number' || !Number.isFinite(result)) {
      ctx.issues.push(`${label}: expression does not evaluate to a finite number`)
      return undefined
    }
    const unit = inferUnit(expr, ctx, label)
    return unit !== undefined ? { value: result, unit } : result
  } catch (e) {
    ctx.issues.push(`${label}: expression error — ${e instanceof Error ? e.message : String(e)}`)
    return undefined
  }
}

function inferUnit(expr: string, ctx: Ctx, label: string): string | undefined {
  const units = new Set<string>()
  for (const match of expr.matchAll(/\{([^{}]+)\}/g)) {
    const value = ctx.refIndex.get(match[1])
    if (typeof value === 'object' && value !== null && 'unit' in value) {
      units.add(String((value as { unit: unknown }).unit))
    }
  }
  if (units.size > 1) {
    ctx.issues.push(`${label}: expression mixes units (${[...units].join(', ')}) — no unit inferred`)
    return undefined
  }
  return units.values().next().value
}

// ---- color op evaluation ----

function evalColorOpValue(
  op: Record<string, unknown>,
  ctx: Ctx,
  label: string
): Color | undefined {
  const colorOf = (v: unknown): Color | undefined => {
    if (isColorValue(v)) return v as Color
    if (typeof v === 'string' && v.startsWith('{')) {
      const resolved = ctx.refIndex.get(v.slice(1, -1))
      if (isColorValue(resolved)) return resolved as Color
    }
    return undefined
  }
  const num = (v: unknown): number | undefined => {
    if (typeof v === 'number') return v
    if (typeof v === 'string' && v.startsWith('{')) {
      const resolved = ctx.refIndex.get(v.slice(1, -1))
      if (typeof resolved === 'number') return resolved
      if (typeof resolved === 'object' && resolved !== null && 'value' in resolved) {
        return (resolved as { value: number }).value
      }
    }
    return undefined
  }

  let result: Color | undefined
  switch (op.$op) {
    case 'mix': {
      const a = colorOf(op.a)
      const b = colorOf(op.b)
      const t = num(op.t)
      if (a !== undefined && b !== undefined && t !== undefined) result = mixOklab(a, b, t)
      break
    }
    case 'darken': case 'lighten': {
      const c = colorOf(op.color)
      const amount = num(op.amount)
      if (c !== undefined && amount !== undefined) {
        result = adjustLightness(c, op.$op === 'darken' ? -amount : amount)
      }
      break
    }
    case 'alpha': {
      const c = colorOf(op.color)
      const amount = num(op.amount)
      if (c !== undefined && amount !== undefined) result = withAlpha(c, amount)
      break
    }
  }
  if (result === undefined) {
    ctx.issues.push(`${label}: color op "${op.$op}" could not be evaluated`)
  }
  return result
}

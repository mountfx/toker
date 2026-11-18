import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { generate } from '@token-schema/core'
import { loadJson, printIssues } from '../load.js'

const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.scss', '.html', '.vue', '.svelte', '.astro'])
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.next', 'build', 'coverage', 'tokens'])

interface Violation {
  file: string
  line: number
  kind: string
  match: string
}

const HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g
const FUNC_RE = /\b(?:oklch|rgb|rgba|hsl|hsla)\(/g
const CSS_VAR_RE = /--([a-zA-Z][a-zA-Z0-9-]*)/g

async function collectFiles(target: string, out: string[]): Promise<void> {
  const s = await stat(target)
  if (s.isDirectory()) {
    for (const entry of await readdir(target, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
      await collectFiles(join(target, entry.name), out)
    }
    return
  }
  if (s.isFile() && SCAN_EXTENSIONS.has(extname(target))) out.push(target)
}

function knownVars(tokensJson: unknown): Set<string> {
  const vars = new Set<string>(['tw'])
  const t = tokensJson as {
    tokens: Record<string, unknown>
    groups: Record<string, Record<string, unknown>>
  }
  for (const name of Object.keys(t.tokens)) {
    vars.add(name)
    vars.add(`color-${name}`)
  }
  for (const tokens of Object.values(t.groups)) {
    for (const path of Object.keys(tokens)) {
      vars.add(path.replace(/\./g, '-'))
    }
  }
  return vars
}

export async function runLint(paths: string[], schemaPath: string, dataPath: string | undefined): Promise<number> {
  let known: Set<string>
  try {
    const schema = await loadJson(schemaPath)
    const data = dataPath !== undefined ? await loadJson(dataPath) : undefined
    known = knownVars(generate(schema, { data }).tokens)
  } catch (e) {
    printIssues(e)
    return 1
  }

  const files: string[] = []
  for (const p of paths) await collectFiles(p, files)
  if (files.length === 0) {
    console.log('no files to lint')
    return 0
  }

  const violations: Violation[] = []
  for (const file of files) {
    const rel = relative(process.cwd(), file)
    const text = await readFile(file, 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      for (const m of line.matchAll(HEX_RE)) {
        violations.push({ file: rel, line: i + 1, kind: 'raw hex color', match: m[0] })
      }
      for (const m of line.matchAll(FUNC_RE)) {
        violations.push({ file: rel, line: i + 1, kind: 'raw color function', match: m[0] })
      }
      for (const m of line.matchAll(CSS_VAR_RE)) {
        if (!known.has(m[1])) {
          violations.push({ file: rel, line: i + 1, kind: 'unknown CSS variable', match: `--${m[1]}` })
        }
      }
    }
  }

  if (violations.length === 0) {
    console.log(`✓ ${files.length} file(s) clean`)
    return 0
  }
  console.error(`✗ ${violations.length} violation(s):`)
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}  ${v.kind}: ${v.match}`)
  }
  return 1
}

import { readFile, writeFile } from 'node:fs/promises'
import { parseTokenTreeIssues } from '@token-schema/core'

type Node = Record<string, unknown>

function migrateValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  if ('$ref' in record) {
    const out: Record<string, unknown> = { $path: record.$ref }
    if ('opacity' in record) out.alpha = record.opacity
    return out
  }
  if ('$base' in record && '$offset' in record) {
    return { $path: record.$base, offset: record.$offset }
  }
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(record)) {
    out[key] = migrateValue(v)
  }
  return out
}

function migrateTree(node: unknown): unknown {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return node
  const record = node as Record<string, unknown>
  if ('$path' in record || '$ref' in record || '$base' in record) return migrateValue(record)
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(record)) {
    out[key] = migrateTree(v)
  }
  return out
}

export async function runMigrate(schemaPath: string, outputPath?: string): Promise<number> {
  try {
    const raw = await readFile(schemaPath, 'utf8')
    const parsed = JSON.parse(raw)
    const migrated = migrateTree(parsed)
    const out = outputPath ?? schemaPath
    await writeFile(out, JSON.stringify(migrated, null, 2) + '\n')
    const issues = parseTokenTreeIssues(migrated)
    if (issues.length > 0) {
      console.log(`⚠ migrated schema has ${issues.length} validation issue(s):`)
      for (const issue of issues) console.log(`  - ${issue}`)
    } else {
      console.log('✓ migrated schema validates cleanly')
    }
    console.log(`✓ wrote ${out}`)
    return 0
  } catch (e) {
    console.error(`✗ ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
}

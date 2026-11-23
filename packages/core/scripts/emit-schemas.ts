/**
 * Emits the published JSON Schemas for the two artifacts (the tree and the
 * schema profile) from their zod definitions — single source of truth for
 * runtime validation and the emitted artifacts. Output goes to
 * packages/core/schemas/ (shipped via package.json `files`).
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { treeSchema } from '../src/tree-schema'
import { definitionSchema } from '../src/schema'

const OUT = new URL('../schemas/', import.meta.url)

function emit(name: string, schema: unknown): void {
  const json = z.toJSONSchema(schema as z.ZodType, {
    io: 'input',
    unrepresentable: 'any'
  })
  ;(json as Record<string, unknown>).$id = `https://unpkg.com/@token-schema/core@0.4.0/schemas/${name}`
  ;(json as Record<string, unknown>)['$comment'] =
    'Emitted from @token-schema/core zod definitions — do not edit by hand. Profile extensions over DTCG 2025.10 are documented in docs/format.md §5.'
  return JSON.stringify(json, null, 2) + '\n'
}

await mkdir(OUT, { recursive: true })
await writeFile(new URL('tree.schema.json', OUT), emit('tree.schema.json', treeSchema))
await writeFile(new URL('schema.schema.json', OUT), emit('schema.schema.json', definitionSchema))
console.log('schemas emitted to packages/core/schemas/')

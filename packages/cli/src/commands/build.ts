import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { generate, shadcnSchema, shadcnData } from '@token-schema/core'
import { loadJson, fail } from '../load.js'

export async function runInit(dir: string): Promise<void> {
  const out = resolve(dir)
  await mkdir(out, { recursive: true })
  await writeFile(join(out, 'shadcn.schema.json'), JSON.stringify(shadcnSchema, null, 2) + '\n')
  await writeFile(join(out, 'data.json'), JSON.stringify(shadcnData, null, 2) + '\n')
  console.log(`✓ wrote ${join(out, 'shadcn.schema.json')}`)
  console.log(`✓ wrote ${join(out, 'data.json')}`)
  console.log('')
  console.log('Next steps:')
  console.log('  1. Edit shadcn.schema.json — the tree is the contract; references define the wiring')
  console.log('  2. Replace the placeholder scales in data.json with real hex values (they mirror the "color" placeholders)')
  console.log(`  3. token-schema build --schema ${join(out, 'shadcn.schema.json')} --data ${join(out, 'data.json')}`)
}

export async function runBuild(schemaPath: string, dataPath: string | undefined, outDir: string): Promise<void> {
  try {
    const schema = await loadJson(schemaPath)
    const data = dataPath !== undefined ? await loadJson(dataPath) : undefined
    const result = generate(schema, { data })
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'globals.css'), result.css)
    await writeFile(join(outDir, 'figma.json'), JSON.stringify(result.figma, null, 2) + '\n')
    await writeFile(join(outDir, 'tokens.json'), JSON.stringify(result.tokens, null, 2) + '\n')
    await writeFile(join(outDir, 'AGENTS.md'), result.agentsMd)
    await writeFile(join(outDir, 'tokens.resolved.json'), JSON.stringify(result.resolved, null, 2) + '\n')
    const varCount = result.figma.collections.reduce((n, c) => n + c.variables.length, 0)
    console.log(`✓ ${outDir}/globals.css`)
    console.log(`✓ ${outDir}/figma.json (${result.figma.collections.length} collections, ${varCount} variables)`)
    console.log(`✓ ${outDir}/tokens.json`)
    console.log(`✓ ${outDir}/AGENTS.md`)
    console.log(`✓ ${outDir}/tokens.resolved.json`)
  } catch (e) {
    fail(e)
  }
}

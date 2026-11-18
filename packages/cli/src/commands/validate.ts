import { generate } from '@token-schema/core'
import { loadJson, printIssues } from '../load.js'

export async function runValidate(schemaPath: string, dataPath: string | undefined): Promise<number> {
  try {
    const schema = await loadJson(schemaPath)
    const data = dataPath !== undefined ? await loadJson(dataPath) : undefined
    const result = generate(schema, { data })
    const varCount = result.figma.collections.reduce((n, c) => n + c.variables.length, 0)
    console.log(`✓ schema is valid (${result.figma.collections.length} collections, ${varCount} variables, contract node "${result.resolved.meta.contractNode}", variants: ${result.resolved.meta.variants.join('/')})`)
    return 0
  } catch (e) {
    printIssues(e)
    return 1
  }
}

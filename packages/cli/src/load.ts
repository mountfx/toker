export async function loadJson(path: string): Promise<unknown> {
  const { readFile } = await import('node:fs/promises')
  const text = await readFile(path, 'utf8')
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`cannot parse JSON file ${path}: ${(e as Error).message}`)
  }
}

export function printIssues(e: unknown): void {
  if (e instanceof Error && e.name === 'ValidationError') {
    const issues = (e as Error & { issues?: string[] }).issues ?? []
    console.error(`✗ ${issues.length} issue(s):`)
    for (const issue of issues) console.error(`  - ${issue}`)
    return
  }
  console.error(`✗ ${(e as Error).message}`)
}

export function fail(e: unknown): never {
  printIssues(e)
  process.exit(1)
}

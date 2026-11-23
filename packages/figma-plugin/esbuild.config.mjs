import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })

await build({
  entryPoints: ['src/code.ts'],
  bundle: true,
  outfile: 'dist/code.js',
  format: 'iife',
  target: 'es2020',
  minify: false
})

await cp('src/ui.html', 'dist/ui.html')

// figma's plugin sandbox statically rejects any text matching an import
// expression — dependency comments have shipped them before (zod), which
// makes the whole plugin fail to load. strip comment lines that contain one,
// then assert neither artifact carries the pattern.
const sandboxPattern = /import\s*\(/
const code = await readFile('dist/code.js', 'utf8')
const sanitized = code
  .split('\n')
  .filter(line => {
    const trimmed = line.trimStart()
    return !(trimmed.startsWith('//') && sandboxPattern.test(line))
  })
  .join('\n')
if (sandboxPattern.test(sanitized)) {
  throw new Error("dist/code.js still contains an import expression — figma's sandbox would reject the plugin")
}
await writeFile('dist/code.js', sanitized)
const ui = await readFile('dist/ui.html', 'utf8')
if (sandboxPattern.test(ui)) {
  throw new Error("dist/ui.html contains an import expression — figma's sandbox would reject the plugin")
}
console.log('plugin built to dist/')

import { build } from 'esbuild'
import { cp, mkdir } from 'node:fs/promises'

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
console.log('plugin built to dist/')

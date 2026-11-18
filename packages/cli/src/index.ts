import { Command } from 'commander'
import { runBuild, runInit } from './commands/build.js'
import { runValidate } from './commands/validate.js'
import { runLint } from './commands/lint.js'
import { runMigrate } from './commands/migrate.js'

const program = new Command()

program
  .name('token-schema')
  .description('Generate Tailwind v4 CSS, Figma variables JSON, tokens.json, tokens.resolved.json and AGENTS.md from a token tree schema')
  .version('0.2.0')

program
  .command('init')
  .description('scaffold a starter shadcn.schema.json and data.json')
  .option('-o, --out <dir>', 'target directory', '.')
  .action((opts: { out: string }) => runInit(opts.out))

program
  .command('build')
  .description('generate globals.css, figma.json, tokens.json, AGENTS.md and tokens.resolved.json')
  .requiredOption('--schema <path>', 'path to the token tree schema (e.g. shadcn.schema.json)')
  .option('--data <path>', 'path to data.json filling "color"/"number"/"string" placeholders')
  .option('-o, --out <dir>', 'output directory', 'tokens')
  .action((opts: { schema: string; data?: string; out: string }) =>
    runBuild(opts.schema, opts.data, opts.out)
  )

program
  .command('validate')
  .description('validate the schema (and data) without writing output')
  .requiredOption('--schema <path>', 'path to the token tree schema')
  .option('--data <path>', 'path to data.json')
  .action(async (opts: { schema: string; data?: string }) => {
    const code = await runValidate(opts.schema, opts.data)
    if (code !== 0) process.exit(code)
  })

program
  .command('migrate')
  .description('migrate a schema file from the old grammar ($ref/opacity/$base+$offset) to the current grammar ($path/alpha/offset)')
  .argument('<schema>', 'path to the schema file to migrate')
  .argument('[output]', 'output path (defaults to overwriting the input)')
  .action(async (schema: string, output?: string) => {
    const code = await runMigrate(schema, output)
    if (code !== 0) process.exit(code)
  })

program
  .command('lint')
  .description('fail on raw color literals and unknown CSS variables in source files')
  .argument('<paths...>', 'files or directories to lint')
  .requiredOption('--schema <path>', 'path to the token tree schema')
  .option('--data <path>', 'path to data.json')
  .action(async (paths: string[], opts: { schema: string; data?: string }) => {
    const code = await runLint(paths, opts.schema, opts.data)
    if (code !== 0) process.exit(code)
  })

program.parse()

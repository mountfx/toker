import type { Tree } from '../tree'
import type { OutputTarget, RenderResult } from './types'

export const jsonTarget: OutputTarget = {
  name: 'json',
  label: 'JSON',
  filename: 'tokens.json',
  render(tree: Tree): RenderResult {
    // the $schema stamp identifies the profile schema (our tree shape, a
    // DTCG 2025.10 profile with documented extensions — see docs/format.md §5)
    const stamped = { $schema: 'https://unpkg.com/@token-schema/core@0.4.0/schemas/tree.schema.json', ...tree }
    return {
      files: [{ name: 'tokens.json', content: JSON.stringify(stamped, null, 2) + '\n' }],
      warnings: []
    }
  }
}

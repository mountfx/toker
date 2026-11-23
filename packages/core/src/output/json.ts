import type { Tree } from '../tree'
import type { OutputTarget, RenderResult } from './types'

export const jsonTarget: OutputTarget = {
  name: 'json',
  label: 'JSON',
  filename: 'tokens.json',
  render(tree: Tree): RenderResult {
    return {
      files: [{ name: 'tokens.json', content: JSON.stringify(tree, null, 2) + '\n' }],
      warnings: []
    }
  }
}

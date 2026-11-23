import type { ResolverDocument } from '../resolver-doc'
import type { OutputTarget, RenderResult } from './types'

export const jsonTarget: OutputTarget = {
  name: 'json',
  label: 'JSON',
  filename: 'tokens.json',
  render(doc: ResolverDocument): RenderResult {
    // the $schema stamp identifies the DTCG resolver format (2025.10) — the
    // document IS a DTCG resolver document with no invented extensions
    const stamped = { $schema: 'https://designtokens.org/tr/2025.10/format/', ...doc }
    return {
      files: [{ name: 'tokens.json', content: JSON.stringify(stamped, null, 2) + '\n' }],
      warnings: []
    }
  }
}

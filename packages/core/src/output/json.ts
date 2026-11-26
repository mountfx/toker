import type { ResolverDocument } from '../resolver-doc.ts'
import type { OutputTarget, RenderResult } from './types.ts'

export const jsonTarget: OutputTarget = {
  name: 'json',
  label: 'JSON',
  filename: 'tokens.json',
  render(doc: ResolverDocument): RenderResult {
    // the $schema stamp names the document's own format: the official DTCG
    // resolver schema (the same schemaId the official test-suite fixtures
    // carry) — the document IS a DTCG resolver document, no invented extensions
    const stamped = { $schema: 'https://www.designtokens.org/schemas/2025.10/resolver.json', ...doc }
    return {
      files: [{ name: 'tokens.json', content: JSON.stringify(stamped, null, 2) + '\n' }],
      warnings: []
    }
  }
}

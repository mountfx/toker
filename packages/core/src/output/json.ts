import type { ResolverDocument } from '../resolver-doc.ts'
import type { OutputTarget, RenderResult } from './types.ts'

/** renders the resolver document verbatim — the interchange itself, stamped
 *  with the `$schema` of the official DTCG resolver schema (the same
 *  schemaId the official test-suite fixtures carry). No invented extensions. */
export function renderJson(doc: ResolverDocument): RenderResult {
  const stamped = { $schema: 'https://www.designtokens.org/schemas/2025.10/resolver.json', ...doc }
  return {
    files: [{ name: 'tokens.json', content: JSON.stringify(stamped, null, 2) + '\n' }],
    warnings: []
  }
}

export const jsonTarget: OutputTarget = {
  name: 'json',
  label: 'JSON',
  filename: 'tokens.json',
  render: renderJson
}

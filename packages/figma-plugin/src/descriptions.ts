import { EXT_KEY } from '@token-schema/core'

/**
 * Provenance serialization for figma description fields — the round-trip
 * mechanism for derivation formulas, axis contexts, and other metadata that
 * figma cannot store natively.
 */

const PROVENANCE_PREFIX = 'token-schema: '

export function parseDescription(description: string | undefined): {
  provenance: Record<string, unknown>
  description?: string
} {
  if (description === undefined || !description.startsWith(PROVENANCE_PREFIX)) {
    return { provenance: {}, description }
  }
  const rest = description.slice(PROVENANCE_PREFIX.length)
  const newline = rest.indexOf('\n')
  const jsonPart = newline === -1 ? rest : rest.slice(0, newline)
  const human = newline === -1 ? undefined : rest.slice(newline + 1).trim() || undefined
  try {
    const parsed = JSON.parse(jsonPart)
    return { provenance: typeof parsed === 'object' && parsed !== null ? parsed : {}, description: human }
  } catch {
    return { provenance: {}, description }
  }
}

export function serializeDescription(provenance: Record<string, unknown>, description?: string): string {
  const json = JSON.stringify(provenance)
  return description !== undefined && description.length > 0 ? `${PROVENANCE_PREFIX}${json}\n${description}` : `${PROVENANCE_PREFIX}${json}`
}

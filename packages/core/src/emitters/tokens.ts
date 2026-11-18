import type { Materialized } from '../materialize'
import type { TokensOutput } from '../types'

export function emitTokens(m: Materialized): TokensOutput {
  const tokens: TokensOutput['tokens'] = {}
  for (const [name, token] of Object.entries(m.contract.tokens)) {
    const values: Record<string, TokensOutput['tokens'][string]['values'][string]> = {}
    const chains: Record<string, string[]> = {}
    for (const [variant, value] of Object.entries(token.variants)) {
      values[variant] = value
      chains[variant] = value.chain
    }
    tokens[name] = {
      ...(token.description !== undefined ? { description: token.description } : {}),
      values,
      chains
    }
  }
  return {
    meta: m.resolved.meta,
    tokens,
    groups: structuredClone(m.groups)
  }
}

import { materializeTree } from './materialize'
import { emitCss } from './emitters/css'
import { emitTokens } from './emitters/tokens'
import { emitAgentsMd } from './emitters/agents'
import type { GenerateOptions, GenerateResult } from './types'

export function generate(schemaJson: unknown, opts: GenerateOptions = {}): GenerateResult {
  const materialized = materializeTree(schemaJson, opts.data)
  return {
    resolved: materialized.resolved,
    css: emitCss(materialized),
    figma: materialized.figma,
    tokens: emitTokens(materialized),
    agentsMd: emitAgentsMd(materialized)
  }
}

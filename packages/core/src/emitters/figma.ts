import type { Materialized } from '../materialize'
import type { FigmaOutput } from '../types'

export function emitFigma(m: Materialized): FigmaOutput {
  return structuredClone(m.figma)
}

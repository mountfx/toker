import { exportResolverDoc } from './src/export'
import type { FigmaOutput, FigmaVariable } from './src/figma-types'
const colorVar = (name: string, values: any): FigmaVariable => ({ name, type: 'COLOR', values })
// composed
const out1: FigmaOutput = { collections: [{ name: 'Color', modes: ['Default'], hiddenFromPublishing: false, variables: [
  colorVar('base', { Default: '#0b57d0' }),
  colorVar('faded', { Default: { color: { $alias: 'Color/base' }, opacity: 50 } })
] }] }
const r1 = exportResolverDoc(out1)
console.log('composed warnings:', r1.warnings)
console.log('faded:', JSON.stringify((r1.document.sets!.Color.sources[0] as any).faded))
// native
const out2: FigmaOutput = { collections: [{ name: 'Color', modes: ['Default'], hiddenFromPublishing: false, variables: [
  colorVar('native', { Default: { colorSpace: 'srgb', components: [0.2, 0.4, 0.6] } })
] }] }
const r2 = exportResolverDoc(out2)
console.log('native warnings:', r2.warnings)
// name warning
const out3: FigmaOutput = { collections: [{ name: 'Color', modes: ['Default'], hiddenFromPublishing: false, variables: [colorVar('a.b', { Default: '#ffffff' })] }] }
const r3 = exportResolverDoc(out3)
console.log('name warnings:', r3.warnings)

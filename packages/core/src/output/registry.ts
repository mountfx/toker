import type { OutputTarget } from './types.ts'
import { jsonTarget } from './json.ts'
import { tailwindTarget } from './tailwind.ts'
import { swiftuiTarget } from './swiftui.ts'
import { kotlinTarget } from './kotlin.ts'

/**
 * The output-target registry — every translation from a token tree into
 * platform code. Adding a target is one module plus one entry here.
 */
export const outputTargets: OutputTarget[] = [jsonTarget, tailwindTarget, swiftuiTarget, kotlinTarget]

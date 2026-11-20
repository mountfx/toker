import type { OutputTarget } from './types'
import { jsonTarget } from './json'
import { tailwindTarget } from './tailwind'
import { swiftuiTarget } from './swiftui'
import { kotlinTarget } from './kotlin'

/**
 * The output-target registry — every translation from a token tree into
 * platform code. Adding a target is one module plus one entry here.
 */
export const outputTargets: OutputTarget[] = [jsonTarget, tailwindTarget, swiftuiTarget, kotlinTarget]

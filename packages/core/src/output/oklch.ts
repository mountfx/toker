/**
 * OKLCH formatting for the tailwind target (shadcn emits oklch()). Conversion
 * math lives in color.ts; this module only formats.
 */
import { srgbToOklab, type Color } from '../color.ts'

/** rounds to 3 decimals and trims trailing zeros the way shadcn prints values */
function format(n: number): string {
  return String(Math.round(n * 1000) / 1000)
}

/** DTCG color → "oklch(L C H)" or "oklch(L C H / a%)" */
export function colorToOklch(c: Color): string {
  const lab = srgbToOklab(c)
  const C = Math.sqrt(lab.a * lab.a + lab.b * lab.b)
  const nearZero = C < 0.0005
  let H = nearZero ? 0 : (Math.atan2(lab.b, lab.a) * 180) / Math.PI
  if (H < 0) H += 360

  const parts = [format(lab.L), nearZero ? '0' : format(C), format(H)]
  const alpha = c.alpha ?? 1
  if (alpha < 1) {
    parts.push(`/ ${Math.round(alpha * 100)}%`)
  }
  return `oklch(${parts.join(' ')})`
}

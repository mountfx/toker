/**
 * Unit conversions for the dimension type's two DTCG units.
 *
 * The spec (2025.10) defines `px` as the platform-neutral unit — "equivalent
 * to dp on Android and pt on iOS" — and `rem` as "multiple of system's
 * default font size", deliberately without a normative px factor. The factor
 * below is the browser-default convention; it is the ONLY place in the
 * codebase where rem and px meet. Targets declare units verbatim in CSS;
 * platforms without a rem concept (figma variables, native code) convert
 * rem → px at their boundary.
 */

/** the browser-default root font size — the convention the spec leaves open */
export const PX_PER_REM = 16

/** converts a rem magnitude to its px equivalent (×16) */
export function remToPx(rem: number): number {
  return rem * PX_PER_REM
}

/** converts a px magnitude to its rem equivalent (÷16, float noise trimmed) */
export function pxToRem(px: number): number {
  return Math.round((px / PX_PER_REM) * 10000) / 10000
}

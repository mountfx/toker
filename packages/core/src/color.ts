/**
 * Color conversions and operations. Internal representation follows the DTCG
 * color value: gamma-encoded sRGB components (0–1) plus an optional alpha.
 * Derivations interpolate in OKLab (as CSS `color-mix(in oklab, …)`) and
 * adjust lightness on the OKLab L channel.
 */

/** the DTCG color value — gamma-encoded sRGB components (0–1) with an
 *  optional alpha; `hex` carries the normalized 6-digit form when the value
 *  originated from one. Derivations interpolate in OKLab (§1.5). */
export interface Color {
  colorSpace: 'srgb'
  components: [number, number, number]
  alpha?: number
  hex?: string
}

/** a length: the DTCG dimension's closed unit set. Schemas declare the
 *  semantically correct unit per token (§1.6 — `rem` scales, `px` hairlines);
 *  CSS emits the unit verbatim, figma and native code convert via
 *  {@linkcode PX_PER_REM}. */
export interface DimensionValue {
  value: number
  unit: 'px' | 'rem'
}

/** type guard: the DTCG color object form (`{ colorSpace, components, … }`) */
export function isColorValue(v: unknown): v is Color {
  return typeof v === 'object' && v !== null && 'colorSpace' in v
}

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

/** type guard: any CSS hex form — 3, 6, or 8 digits. The DTCG-representable
 *  subset is the 6/8-digit form ({@linkcode isHexColor}); 3-digit shorthand
 *  is CSS-only and is normalized by {@linkcode hexToColor}. */
export function isHex(v: unknown): v is string {
  return typeof v === 'string' && HEX_RE.test(v)
}

/** the DTCG-representable hex form — exactly 6 or 8 digits; 3-digit shorthand is CSS-only */
export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(v)
}

function componentHex(c: number): string {
  return Math.round(Math.min(1, Math.max(0, c)) * 255)
    .toString(16)
    .padStart(2, '0')
}

/** parses a 3/6/8-digit hex into a DTCG color; the hex field is normalized to 6 digits */
export function hexToColor(hex: string): Color | undefined {
  if (!isHex(hex)) return undefined
  let h = hex.slice(1)
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
  const color: Color = {
    colorSpace: 'srgb',
    components: [byte(0), byte(2), byte(4)],
    hex: `#${h.slice(0, 6).toLowerCase()}`
  }
  if (h.length === 8) {
    const alpha = parseInt(h.slice(6, 8), 16) / 255
    if (alpha < 1) color.alpha = alpha
  }
  return color
}

/** 6-digit hex (the readable form); alpha lives in the color's alpha field */
export function colorToHex(c: Color): string {
  const hex = `#${c.components.map(componentHex).join('')}`
  if (c.alpha !== undefined && c.alpha < 1) {
    return `${hex}${componentHex(c.alpha)}`
  }
  return hex
}

function decode(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function encode(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.min(1, Math.max(0, v))
}

export interface Oklab { L: number; a: number; b: number }

export function srgbToOklab(c: Color): Oklab {
  const [r, g, b] = c.components.map(decode)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  }
}

export function oklabToSrgb(lab: Oklab, alpha?: number): Color {
  const l = (lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b) ** 3
  const m = (lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b) ** 3
  const s = (lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b) ** 3
  const color: Color = {
    colorSpace: 'srgb',
    components: [
      encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    ]
  }
  if (alpha !== undefined && alpha < 1) color.alpha = alpha
  return color
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** cartesian OKLab interpolation with alpha lerp — CSS color-mix(in oklab, …) semantics */
export function mixOklab(a: Color, b: Color, t: number): Color {
  const la = srgbToOklab(a)
  const lb = srgbToOklab(b)
  const lab: Oklab = {
    L: la.L + (lb.L - la.L) * t,
    a: la.a + (lb.a - la.a) * t,
    b: la.b + (lb.b - la.b) * t
  }
  const alphaA = a.alpha ?? 1
  const alphaB = b.alpha ?? 1
  return oklabToSrgb(lab, alphaA + (alphaB - alphaA) * t)
}

/** OKLab L channel adjust, clamped to [0, 1] — darken (negative) / lighten (positive) */
export function adjustLightness(c: Color, delta: number): Color {
  const lab = srgbToOklab(c)
  return oklabToSrgb({ ...lab, L: clamp01(lab.L + delta) }, c.alpha)
}

export function withAlpha(c: Color, amount: number): Color {
  return { ...c, alpha: clamp01(amount) }
}

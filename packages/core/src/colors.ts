import { parse, formatHex, converter } from 'culori'

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/

export function isHex(value: string): boolean {
  return HEX_RE.test(value)
}

export function normalizeHex(value: string): string {
  const parsed = parse(value)
  if (!parsed) return value.toLowerCase()
  const formatted = formatHex(parsed)
  const alpha = parsed.alpha
  if (alpha !== undefined && alpha < 1) {
    return `${formatted}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`
  }
  return formatted ?? value.toLowerCase()
}

const toOklch = converter('oklch')

export function toOklchString(hex: string): string {
  const parsed = parse(hex)
  const c = parsed ? toOklch(parsed) : null
  if (!c) return hex
  const l = round(c.l ?? 0, 3)
  const chroma = round(c.c ?? 0, 4)
  const hue = round(c.h ?? 0, 2)
  const alpha = parsed?.alpha
  if (alpha !== undefined && alpha < 1) return `oklch(${l} ${chroma} ${hue} / ${alpha})`
  return `oklch(${l} ${chroma} ${hue})`
}

function round(n: number, d: number): number {
  return Number(n.toFixed(d))
}

export function toPx(value: string): number | null {
  const m = /^(-?[0-9.]+)(px|rem)$/.exec(value.trim())
  if (!m) return null
  const n = Number.parseFloat(m[1])
  return Number.isFinite(n) ? (m[2] === 'rem' ? n * 16 : n) : null
}

export function pxToRem(px: number): string {
  return `${Number((px / 16).toFixed(4))}rem`
}

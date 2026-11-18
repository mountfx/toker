declare module 'culori' {
  export interface CuloriColor {
    mode: string
    alpha?: number
    [key: string]: any
  }
  export function parse(css: string, options?: object): CuloriColor | undefined
  export function formatHex(color: CuloriColor, options?: object): string | undefined
  export function converter(mode: string): (color: CuloriColor) => CuloriColor
}

import type { OutputTarget } from './types.ts'
import type { ResolverDocument } from '../resolver-doc.ts'
import type { RenderResult } from './types.ts'
import { renderJson, jsonTarget } from './json.ts'
import { renderTailwind, tailwindTarget } from './tailwind.ts'
import { renderSwiftUI, swiftuiTarget } from './swiftui.ts'
import { renderKotlin, kotlinTarget } from './kotlin.ts'
import { renderReactNative, reactNativeTarget } from './react-native.ts'

/** the output manifest — for consumers that enumerate (the figma plugin's
 *  target picker, CLIs that render everything and write to each `filename`).
 *  For a statically known target, call {@linkcode render.tailwind} & co.
 *  directly. Both views compose from the same functions — they cannot
 *  drift. Adding a target is one module plus one entry here. */
export const outputTargets: OutputTarget[] = [jsonTarget, tailwindTarget, swiftuiTarget, kotlinTarget, reactNativeTarget]

/** render the document into one target's artifact — pure, a function of the
 *  document alone (§0 rule 9): no schema, no data, no input at render time.
 *  Values unrepresentable in a target are dropped with a warning, never
 *  silently. */
export const render: {
  /** Tailwind CSS v4 — the shadcn/ui-style `globals.css` (§4.2): every
   *  modifier an axis as cascade layers, declared scales in `@theme static`,
   *  an arithmetic spacing scale collapsed to its `--spacing` multiplier */
  tailwind(doc: ResolverDocument): RenderResult
  /** SwiftUI — `Tokens.swift` (§4.3): namespaces nest by path, tokens
   *  referencing another modifier's layer become axis-parameterized
   *  functions, composed colors keep their reference + opacity */
  swiftui(doc: ResolverDocument): RenderResult
  /** Kotlin/Compose — `Tokens.kt`: the same axis model in Compose idiom */
  kotlin(doc: ResolverDocument): RenderResult
  /** React Native — `tokens.ts` (§4.4): nested `const` objects (dp numbers,
   *  RN color strings), axis selection as string-literal unions + per-case
   *  objects, scale derivations as getters, composed colors via `withAlpha` */
  reactNative(doc: ResolverDocument): RenderResult
  /** the document verbatim, stamped with the official resolver schema's
   *  `$schema` — this IS `tokens.json` */
  json(doc: ResolverDocument): RenderResult
} = {
  tailwind: renderTailwind,
  swiftui: renderSwiftUI,
  kotlin: renderKotlin,
  reactNative: renderReactNative,
  json: renderJson
}

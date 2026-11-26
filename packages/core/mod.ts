/**
 * Toker — design tokens as a DTCG-conformant pipeline.
 *
 * The interchange is a DTCG 2025.10 resolver document: three pure functions
 * take a project from schema to every platform's idiom.
 *
 * - {@linkcode construct} — schema + project data → the resolver document
 *   (that is what `tokens.json` is): palette fill, context expansion, role
 *   binding, derivations baked to concrete values.
 * - {@linkcode resolve} — the document + one input (one context per axis) →
 *   the flat token structure that input resolves to (DTCG resolver §6).
 * - `render` — the document alone → rendered artifacts: `render.tailwind()`
 *   (Tailwind CSS `globals.css`), `render.swiftui()` (`Tokens.swift`),
 *   `render.kotlin()` (`Tokens.kt`), `render.reactNative()` (`tokens.ts`),
 *   `render.json()` (the document verbatim).
 *   `outputTargets` is the manifest for consumers that enumerate;
 *   `schemas.shadcn()` & co. construct from the ready-made schema contracts.
 *
 * ```ts
 * import { schemas, render } from "@mountfx/toker";
 *
 * const { document } = schemas.shadcn({
 *   schemes: { pink: ["#fcf6ff", "…"], neutral: ["#f8f7f8", "…"] },
 *   roles: { primary: "pink", neutral: "neutral", destructive: "pink" }
 * });
 *
 * const globalsCss = render.tailwind(document);
 * ```
 *
 * Everything unresolvable or unrepresentable produces an issue (construct)
 * or a warning (render) — never a silent misinterpretation.
 *
 * @module
 */

export * from './src/index.ts';

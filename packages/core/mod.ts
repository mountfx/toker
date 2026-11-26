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
 * - `outputTargets` — the document alone → rendered artifacts: Tailwind CSS
 *   (`globals.css`), SwiftUI, Kotlin/Compose, and the document verbatim.
 *   `schemaTargets` provide the ready-made shadcn/ui-family schemas.
 *
 * ```ts
 * import { construct, resolve, outputTargets } from "@mountfx/toker";
 *
 * const { document } = construct(schema, {
 *   schemes: { pink: ["#fcf6ff", "…"], neutral: ["#f8f7f8", "…"] },
 *   roles: { primary: "pink", neutral: "neutral", destructive: "pink" }
 * });
 *
 * const { tokens } = resolve(document, { theme: "light" });
 * const globalsCss = outputTargets.find(t => t.name === "tailwind")!.render(document);
 * ```
 *
 * Everything unresolvable or unrepresentable produces an issue (construct)
 * or a warning (render) — never a silent misinterpretation.
 *
 * @module
 */

export * from './src/index.ts';

# AGENTS.md

Instructions for agent-augmented work on this repository. Read this before changing anything;
the normative spec (`docs/format.md`) and this file together define what "correct" means here.

## What this project is

**Toker** — design tokens as a DTCG-conformant pipeline. The interchange is a **DTCG 2025.10
resolver document** (sets / modifiers / contexts / resolutionOrder). `@toker/core` holds the
format and targets; `@toker/studio` is the figma plugin (all figma knowledge lives there).

## Non-negotiable principles

1. **DTCG-native vocabulary.** Do not invent terms the DTCG 2025.10 Format/Resolver specs
   provide. Every deviation from the spec must be documented in `docs/format.md` — if it isn't
   written there, it shouldn't exist in code.
2. **No figma concepts outside `@toker/studio`.** The schema, the construct, the interchange and
   the targets are target-agnostic. Collections/modes are derived at the plugin boundary.
3. **Documents carry concrete values.** The construct bakes derivations (math via expr-eval,
   color ops via OKLab). Targets render values — never formulas, never provenance plumbing.
   If you find yourself re-adding formula rendering, stop and re-read the spec.
4. **Purity.** `construct` and `resolve` never mutate their inputs (the `deepClone` boundary in
   `resolve`'s merge is load-bearing — there is a regression test; keep it).
5. **Never silent.** Unresolvable references, unsupported types, unrepresentable values produce
   issues (construct — abort) or warnings (render — drop), never quiet misinterpretation.
6. **No `structuredClone`.** Figma's plugin sandbox is a V8 isolate without web-platform APIs.
   Use `deepClone` from `@toker/core`. The bundle is greppable for this — keep it clean.
7. **One unit-conversion site.** `PX_PER_REM = 16` in `core/src/units.ts` is the only place rem
   and px meet. Schemas declare units per token (rem = scalable, px = hairlines); CSS emits
   verbatim; figma/native convert at their boundary.
8. **Spec and code move together.** When they disagree, one of them is a bug — fix both in the
   same change.
9. **Three pure functions, one interchange.** `construct(schema, data)` → the resolver document
   (that is what `tokens.json` is); `resolve(document, input)` → flat tokens per input, derived
   and never stored as the interchange; `render(document)` → outputs — a pure function of the
   document alone, no schema, no data at render time (`docs/format.md` §0).
10. **The construct is an interpreter.** The schema declares the generation operations (a
    closed vocabulary — a new one is a spec §1.1 change) and their targets (`palette.set`,
    `families[].modifier`); the data supplies values from the closed input model (`schemes`,
    `roles`). No structural hardcoding, no schema-local code.
11. **Targets interpret conventions, never require them.** Naming conventions may be read from
    the document; schemas never reference output syntax. Dynamic switching = modifier contexts
    (resolve time); static fuel = role bindings (construct time) — both DTCG-native.
12. **Figma is a pure plan plus an imperative executor** — `planImport` (pure, unit-tested) and
    the plugin's wipe-and-rebuild; the only bidirectional target, lossy by documented design
    with warnings at the boundary.
13. **Every modifier is an axis; the output reconstructs the resolution chain in its totality**
    (`docs/format.md` §4). References survive rendering — CSS cascade layers, code identifier
    references and axis-parameterized functions with the transitive dependency closure as the
    signature. An axis reaches a token only through the layer it switches; shadowed and
    partially-defined paths warn, never silently misresolve.

## Module map

| Module | Owns |
| --- | --- |
| `core/src/resolver-doc.ts` | the interchange types, `resolve()` (DTCG §6), `validateResolverDocument` |
| `core/src/construct.ts` | schema + data → resolved document (palette fill, context expansion, role binding, baking, issues) |
| `core/src/token.ts` | value shapes (`TokenNode`, alias strings, §7.3 composed refs), `EXT_KEY` (`dev.toker`) |
| `core/src/units.ts` | `PX_PER_REM`, `remToPx`, `pxToRem` — the only unit conversions |
| `core/src/clone.ts` | `deepClone` — the sandbox-safe cloning mechanism |
| `core/src/output/walk.ts` | resolver document → renderable entries + the axis-dependency analysis (references survive; shadowed paths warn) |
| `core/src/output/tailwind.ts` · `code-model.ts` · `emitter.ts` · `swiftui.ts` · `kotlin.ts` · `react-native.ts` · `json.ts` | the output targets |
| `core/src/targets.ts` | the 5 schema-target contracts (`shadcn`, `shadcn-scheme`, `nuxt-ui`, `chakra`, `radix`) |
| `studio/src/import.ts` | resolver document → figma plan (flat-path alias index, composed → alias+alpha) |
| `studio/src/export.ts` | figma → resolver document (§7.3 JSON Pointers, name round-trip rules) |
| `studio/src/descriptions.ts` | the `toker:` provenance description codec |

## Testing policy

- `pnpm -r test` — vitest in both packages. Everything must stay green.
- **Conformance gate** (`core/test/dtcg-conformance.test.ts`): constructed documents validate
  against the vendored official `format.json` with exactly one documented waiver (the `$root`
  reference path — the format spec's §6.2 prose sanctions what its bundled alias pattern lags;
  `docs/format.md` §3.3/§6); the vendored format and resolver test-suite fixtures gate both the
  schema itself and the resolver-document validator.
- **Plugin fixture gate** (`studio/test/dtcg-conformance.test.ts`): every DTCG fixture classifies
  through the import pipeline — positives accepted, unsupported flagged.
- **Goldens** (`core/test/__snapshots__/`): byte-identical swift/kotlin output. If a change
  regenerates them, the diff must be explainable line-by-line.
- **Sandbox safety**: after building the plugin, `grep -c structuredClone packages/figma-plugin/dist/code.js`
  must be 0.

## Conventions

- Versioning is 0.x; no semver promises yet.
- No comments unless they carry non-obvious rationale; no console.log debris.
- Scratch/debug files (`dbg.mts`, ad-hoc scripts) never get committed.
- Provenance descriptions use the `toker:` prefix — changing it is a wire-format change; the
  round-trip tests must move with it.
- The figma plugin manifest id is stable across renames (it is figma's identity, not branding).

## Commands

```
pnpm install
pnpm -r build     # tsup (core) + esbuild (studio)
pnpm -r test
deno publish --dry-run   # from packages/core — the JSR gate for @mountfx/toker
```

When code and spec disagree, one of them is a bug — fix both together.

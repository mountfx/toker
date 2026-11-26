# @mountfx/toker

Design tokens as a DTCG-conformant pipeline. The interchange is a **DTCG 2025.10
resolver document** — three pure functions take a project from schema to every
platform's idiom:

| Function | Input → Output |
| --- | --- |
| `construct(schema, data)` | schema + project data → the resolver document (palette fill, context expansion, role binding, derivations baked to concrete values) |
| `resolve(document, input)` | document + one input → the flat token structure that input resolves to (DTCG resolver §6) |
| `render(document)` | document alone → rendered artifacts, references intact |

## Example

```ts
import { schemas, render, resolve } from "@mountfx/toker";

const { document, issues } = schemas.shadcn({
  schemes: { pink: ["#fcf6ff", /* …one color per step */] },
  roles: { primary: "pink", neutral: "neutral", destructive: "pink" },
});

const { tokens, warnings } = resolve(document, { theme: "light" });

// every target renders from the document alone
const globalsCss = render.tailwind(document);   // globals.css
const swift      = render.swiftui(document);    // Tokens.swift
const kotlin     = render.kotlin(document);     // Tokens.kt
const rn         = render.reactNative(document); // tokens.ts
const tokensJson = render.json(document);       // tokens.json — the interchange verbatim
```

`schemaTargets` provide the ready-made schema contracts (`shadcn`, `shadcn-scheme`,
`nuxt-ui`, `chakra`, `radix`) — the schema declares the generation operations, the
data supplies values, and every output reconstructs the resolution chain in its
totality: every modifier is an axis, rendered as cascade layers in CSS and
axis-parameterized functions in code.

Everything unresolvable or unrepresentable produces an issue (construct) or a
warning (render) — never a silent misinterpretation.

## Compliance

The DTCG format schema and test-suite (2025.10) are vendored and run as a
conformance gate: every constructed token tree validates against the official
`format.json`, and the resolver-document validator is gated on the official
resolver fixtures.

## The figma plugin

Toker Studio — the figma plugin that imports the resolver document into
variables and exports figma files back — lives in this repository
(`packages/figma-plugin`) and is not part of this npm/JSR package.

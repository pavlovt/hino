# Build tools

Hino uses standard (TC39) decorators and decorator metadata. It does not use
`experimentalDecorators`, `emitDecoratorMetadata` or `reflect-metadata`.

No JavaScript engine runs decorator syntax yet, so the tool that builds your code must
compile it. The repository runs one decorated class under each of these on every commit:

| Tool | Works | What to set |
|---|---|---|
| `tsc`, TypeScript 5.2 and later, including 7 | yes | `target` below `ESNext`; `lib` with `ESNext.Decorators` |
| esbuild 0.21.5 and later | yes | `target` below `esnext` |
| tsx | yes | nothing |
| SWC | yes | `jsc.transform.decoratorVersion: "2023-11"` |
| Vitest 5, Vite 8 | with a plugin | `decorators()` from `hinojs/vite` |
| Node.js running `.ts` files itself | no | use tsx, or build first |

## TypeScript

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023", "ESNext.Decorators"]
  }
}
```

With `target: "ESNext"` the compiler leaves decorators in the output for the engine to
run, and no engine does yet.

## SWC

```json
{
  "jsc": {
    "parser": { "syntax": "typescript", "decorators": true },
    "transform": { "decoratorVersion": "2023-11" },
    "target": "es2022"
  }
}
```

## Vite and Vitest

Oxc, the transformer in Vite 8, compiles only the legacy form of decorators. The plugin
compiles the standard form with esbuild first.

```ts
import { decorators } from 'hinojs/vite'

export default defineConfig({ plugins: [decorators()] })
```

Options: `include` (a regular expression of files, by default TypeScript outside
`node_modules`) and `target` (by default `es2022`).

## `Symbol.metadata`

Decorator metadata is stored under `Symbol.metadata`, which engines do not define yet.
Importing `hinojs` defines it. Because your decorated classes import their decorators from
`hinojs`, this always happens before a class is defined.

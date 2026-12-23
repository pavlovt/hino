# Hino

An application layer for [Hono](https://hono.dev): controllers, dependency injection,
lifecycle, guards and jobs, with Nest-style decorator names on standard (TC39) decorators.

> Status: early development. The API below is the target for 0.1.0 and is not complete yet.
> See [PLAN.md](PLAN.md) for the roadmap.

```ts
import { Controller, Get, Injectable, inject, createApp } from 'hino'

@Injectable()
class GreetingService {
  greet(name: string) {
    return { message: `Hello, ${name}` }
  }
}

@Controller('hello')
class HelloController {
  private greetings = inject(GreetingService)

  @Get(':name')
  hello({ params }: { params: { name: string } }) {
    return this.greetings.greet(params.name)
  }
}

const app = await createApp({ controllers: [HelloController] })
export default app.hono // a plain Hono instance
```

## Build tools

Hino uses standard decorators and decorator metadata (`Symbol.metadata`), without
`experimentalDecorators`, `emitDecoratorMetadata` or `reflect-metadata`.
`pnpm test:toolchains` compiles and runs the same decorated class under each tool:

| Tool | Works | Notes |
|---|---|---|
| `tsc` (TypeScript 5.2+, 7.x) | yes | `target` below `ESNext`, `lib` includes `ESNext.Decorators` |
| esbuild 0.21+ | yes | `target` below `esnext` |
| tsx | yes | no configuration |
| SWC | yes | `jsc.transform.decoratorVersion: "2023-11"` |
| Vitest 5 / Vite 8 | with a plugin | Oxc only compiles legacy decorators; add `decorators()` from `hino/vite` |
| Node.js type stripping | no | Node does not run decorator syntax yet |

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config'
import { decorators } from 'hino/vite'

export default defineConfig({ plugins: [decorators()] })
```

## Development

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm lint
pnpm test:toolchains
```

## Licence

MIT

# Getting started

Hino adds structure to a [Hono](https://hono.dev) app: controllers, services, validation,
guards and lifecycle. The result is still a plain Hono instance, so every Hono middleware,
helper and deployment guide keeps working.

Hino is in development and not on npm yet. This page shows the setup as it will be once it is.

## A new project

```powershell
pnpm create hinojs my-app
```

This copies a small project to `my-app`: a controller, a service and a test, with
TypeScript and Vitest set up for standard decorators, and a note for coding agents. It
asks nothing and generates nothing more: it is a template to change. `npm create hinojs`,
`yarn create hinojs` and `bun create hinojs` do the same. Then:

```powershell
cd my-app
pnpm install
pnpm dev
```

The rest of this page is the same setup by hand, for an existing project.

## Install

```powershell
pnpm add hinojs hono @hono/node-server zod
```

`hono` is a peer dependency. `@hono/node-server` is only needed for `hinojs/node`. Any
[Standard Schema](https://standardschema.dev) library works in place of zod.

Hino needs Hono 5 and Node 22.12 or later.

## TypeScript settings

Hino uses standard decorators. Leave `experimentalDecorators` and `emitDecoratorMetadata`
off, and make sure decorators are compiled rather than passed through:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023", "ESNext.Decorators"],
    "module": "NodeNext",
    "strict": true
  }
}
```

See [Build tools](build-tools.md) for esbuild, SWC and Vitest.

## A first app

A service is a class with `@Injectable()`. A controller is a class with `@Controller()`
whose methods are routes. `inject()` connects them.

```ts
import { Controller, Get, Injectable, inject, createApp } from 'hinojs'
import { listen } from 'hinojs/node'

@Injectable()
class Greetings {
  greet(name: string) {
    return { message: `Hello, ${name}` }
  }
}

@Controller('hello')
class HelloController {
  private greetings = inject(Greetings)

  @Get(':name')
  hello({ params }: { params: { name: string } }) {
    return this.greetings.greet(params.name)
  }
}

const app = await createApp({ controllers: [HelloController] })
await listen(app, { port: 3000 })
```

```powershell
npx tsx main.ts
```

`GET /hello/Ada` now answers `{"message":"Hello, Ada"}`.

## What `createApp` does

1. Reads the decorators of every controller into a route table. Mistakes such as two
   handlers for one route stop the boot here, before anything is created.
2. Creates every singleton: the controllers and everything they inject. A missing provider
   or a circular dependency stops the boot with the chain that led to it.
3. Registers each route on Hono as one handler.
4. Runs `onApplicationBootstrap()` on every provider that has it.

The returned `app` has `app.hono` (the Hono instance), `app.fetch`, `app.request()` for
tests, `app.routes()`, `app.get(Token)` and `app.close()`.

## Without Node

`hinojs/node` is a convenience. `app.fetch` is a standard fetch handler:

```ts
const app = await createApp({ controllers: [HelloController] })
export default app.hono
```

## With a coding agent

A coding agent knows Nest and has not seen Hino, and Hino uses Nest's names. Without a
hint it writes `@Body()`, constructor injection and `@Module`, and none of them work.
Put this in the project's `AGENTS.md` or `CLAUDE.md`:

```markdown
## Hino

This project uses Hino (the npm package `hinojs`), not NestJS. The decorator names are
Nest's, but the API is not:

- No `@Body()`, `@Param()` or `@Query()`: a route takes schemas, `@Post('', { body })`, and
  the handler receives `({ params, query, body }, c)`.
- No constructor injection: `private users = inject(UserService)` as a field.
- No `@Module`: `createApp({ controllers: [...] })`.
- No pipes, interceptors or exception filters: schemas, middleware and `mapError`.
- No `experimentalDecorators`, `emitDecoratorMetadata` or `reflect-metadata`.

Before writing Hino code, read `node_modules/hinojs/docs/for-agents.md`. The guides are in
`node_modules/hinojs/docs` (`llms.txt` lists them), and `node_modules/hinojs/examples` has one
small tested app per feature (`README.md` there is an index by task). Copy from an example.
```

[Hino for agents](for-agents.md) is the page it points to.

## Next

- [Controllers and routes](controllers.md)
- [Validation and contracts](validation.md)
- [Coming from Nest](coming-from-nest.md)
- [Examples](examples.md): one small tested app per feature
- [Middleware](middleware.md)

# Writing a plugin

Most of what extends an application is not a plugin. Choose the smallest thing that does
the job:

| You want | Write | Example |
|---|---|---|
| something that services inject | a provider: a class with `@Injectable()`, or a token with a factory | a mail client, a feature-flag service |
| a decorator that marks a class or a method, read by your own code | `createMetaKey` and the metadata functions | `@Roles()`, `@Cacheable()` read by a guard or middleware |
| something that must see the whole application, or start and stop with it | a plugin | a scheduler, a queue consumer, a documentation endpoint |

`schedule()`, `events()`, `queues()`, `rateLimit()`, `otel()` and `openapi()` are plugins, and they use nothing that
your own plugin cannot use.

## The interface

```ts
import type { App, Plugin } from 'hinojs'

export function audit(options: { keep?: number } = {}): Plugin {
  return {
    name: 'audit',
    providers: [AuditLog],
    controllers: [AuditController],
    middleware: [AuditHeader],
    mapError: (error) => (error instanceof AuditEntryNotFound ? new NotFoundException() : undefined),
    setup(app: App) {},
    start(app: App) {},
    stop(app: App) {},
  }
}

const app = await createApp({ controllers, plugins: [audit({ keep: 500 })] })
```

A plugin is a function that returns this object, so it can take options. Every field but
`name` is optional.

| Field | When | What it is for |
|---|---|---|
| `providers` | registered before anything is created | what the plugin offers for `inject()`; the application's own `providers` replace them |
| `controllers` | added to the application's before the route table is built | routes that get the prefix, the app's guards, versioning and `requireGuards`, and that are in `app.routes()`, the OpenAPI document and the typed client |
| `mount` | mounted after the application's own [`mount`](controllers.md#a-router-behind-guards) | plain Hono routers behind guards or `public`; see [Mounted routers](#mounted-routers) |
| `middleware` | compiled with the application's own; runs after it, in the order of `plugins` | what the plugin must do for every request; see [Middleware](#middleware) |
| `route(route, app)` | once for each route at boot, before anything is created | what the plugin does for the requests of some routes; see [Steps of a route](#steps-of-a-route) |
| `readsAddress` | read at boot | `true` for a plugin that calls [`clientAddress()`](rate-limiting.md#the-clients-address): the app then notes the address when a request arrives, before the client can have gone |
| `aroundRequest(c, next, app)` | around every request, outside the access log and all middleware | tracing; see [Around the work of the app](#around-the-work-of-the-app) |
| `aroundWork(work, run)` | around each job, scheduled run and listener | the same, for work outside a request |
| `logFields()` | for each line of the app's logger, when it is written | fields to add to the line |
| `mapError` | asked for each error, after the application's own `mapError`, in the order of `plugins` | turning the errors the plugin throws into HTTP errors |
| `setup(app)` | once every singleton exists and the routes are registered; before the bootstrap hooks | looking at the application: collect decorated methods, add a plain route to `app.hono` |
| `start(app)` | after the bootstrap hooks | starting timers and consumers: the application is ready |
| `startOnDemand(app)` | in the place of `start`, with `serve: 'on-demand'` (as on [Cloudflare](cloudflare.md)) | throw when the application counts on a timer or a consumer, and warn of what works less well; a plugin with `start` and no `startOnDemand` is named in a warning |
| `stop(app)` | when the app closes, once its open streams have ended and before the shutdown hooks; plugins in reverse order. Also after a boot that failed, whether or not `setup` and `start` ran | stopping what `start` began, and waiting for work in flight |

A plugin that fails in `setup` or `start` stops the boot, and what was created is closed.
A plugin that fails in `stop` is logged, and the others still stop.

## A decorator that the plugin reads

A decorator stores a value under a key, and `setup` finds every method that has one:

```ts
import { type Class, createMetaKey, getMembersWith, type MemberContext, type Plugin, setMemberMeta } from 'hinojs'

const AUDITED = createMetaKey<string>('audit.action')

export function Audited(action: string) {
  return (_value: (...args: any[]) => unknown, context: ClassMethodDecoratorContext): void =>
    setMemberMeta(context as MemberContext, AUDITED, action)
}

export function audit(): Plugin {
  return {
    name: 'audit',
    setup(app) {
      for (const instance of app.instances()) {
        if (typeof instance !== 'object' || instance === null) continue
        for (const [member, action] of getMembersWith(instance.constructor as Class, AUDITED)) {
          // instance[member] is a method decorated with @Audited(action)
        }
      }
    },
  }
}
```

- `app.instances()` holds every singleton: controllers, services, and classes listed in
  `providers`. A class that nothing injects and that is not listed there does not exist,
  so its decorated methods are not found. That is the same rule as for `@Cron()` and
  `@OnEvent()`.
- Say what you collect with `app.collects((cls) => ...)` in `setup`: return a few words
  for a class that has your decorator, such as `'audited methods (@Audited)'`, and
  `undefined` for the rest. The app then stops the boot when such a class is request-scoped
  or transient, and warns when one is first created after the boot. `schedule()`, `events()`
  and `queues()` do this.
- Keep what the plugin collects for one app, not in the plugin object: the same object may
  be given to a second app, as a shared `plugins` array of tests does. A `WeakMap` keyed by
  `app`, or a provider with `useFactory`, does it.
- `getMembersWith` also finds methods that a class inherits.
- For metadata on a route, there is no need to go through instances: `app.routes()` has
  each route's `metadata`, set with `@SetMetadata()` or `createDecorator()`.

### The metadata functions

All come from `hinojs`. The writers take the context of a decorator, and the readers a class. A key
comes from `createMetaKey<T>(name)`, and gives the value its type.

| Function | What it does |
|---|---|
| `setClassMeta(context, key, value)` | stores a value on the class |
| `updateClassMeta(context, key, (current) => next)` | the same, made from the value that the class has, for a decorator that may be repeated |
| `setMemberMeta(context, key, value)` | stores a value on a method or a field; a static or private one is refused |
| `updateMemberMeta(context, key, (current) => next)` | the same, made from the value that the member has |
| `getClassMeta(cls, key)` | the value of the class, or else of the nearest base class that has one |
| `getMemberMeta(cls, member, key)` | the same, for one member |
| `getMembersWith(cls, key)` | every member with the key, as `[name, value]` pairs, those of base classes too |

The `current` of the two `update` functions is what the class itself has so far, not what a base
class has: it is `undefined` for the first decorator of a class.

### A decorator that must not be ignored

A decorator without its plugin does nothing, and nothing says so. Where that is dangerous,
as for a limit or a check, let it say what it needs. An app whose controllers have it, and
whose `plugins` have none of that name, then does not start:

```ts
import { needsPlugin } from 'hinojs'

export function Audited(action: string) {
  return (_value: (...args: any[]) => unknown, context: ClassMethodDecoratorContext): void =>
    // "hino: AccountController.close: @Audited() needs audit() from hino-audit in the `plugins` of the app."
    needsPlugin(context, 'audit', '@Audited() needs audit() from hino-audit')
}
```

It is looked at once, at boot, and on controllers only. It goes by the plugin's `name`: a
plugin of that name satisfies it, whatever it does, and one that you rename does not.
`@RateLimit()` uses it.

## Providers

The plugin's service is a class the application injects. Two rules keep plugins apart:

- **Two plugins that provide the same token stop the boot**, with an error that names both.
  A plugin listed twice is the usual cause. A plugin that can be listed twice, like
  `openapi()` for two documents, provides no token.
- **A list is shared on purpose.** Several plugins may add to one token with
  `multi: true`; see [Lists of providers](dependency-injection.md#lists-of-providers).

The application can replace what a plugin provides, in `providers` or in a test's
`overrides`.

## Events

A plugin tells the application that something happened with an event. An event is a
value that the plugin exports, not something to register:

```ts
import { createEvent, EventBus } from 'hinojs/events'

export const AuditRecorded = createEvent<{ action: string }>('audit.recorded')

@Injectable()
export class AuditLog {
  private bus = inject(EventBus, { optional: true })

  record(action: string) {
    void this.bus?.emit(AuditRecorded, { action })
  }
}
```

- Name the event with the plugin's name as a prefix: `audit.recorded`, `queue.job.failed`.
- Emit only when the app has `events()`: `inject(EventBus, { optional: true })` in a
  provider, or `app.container.has(EventBus)` in `setup`. Providers of every plugin are
  registered before any `setup` runs, so it does not matter which of the two plugins is
  listed first.
- An event tells; it does not ask. A listener cannot change or stop what the plugin does.
  For that, take an option, or let the application replace a provider.

The application listens with `@OnEvent(AuditRecorded)`. In an app without `events()` that
listener is never called, and nothing says so: the core does not know the plugin. Say it
in your plugin's documentation. `hinojs/queue` works this way with
[`JobFailed`](queues.md#failures).

## Middleware

A plugin that needs a middleware to work at all brings it, so that listing the plugin is
enough:

```ts
import type { Context, Next } from 'hono'
import { Injectable, inject, type Middleware, type Plugin } from 'hinojs'

@Injectable()
export class AuditHeader implements Middleware {
  private log = inject(AuditLog)

  async use(c: Context, next: Next) {
    await next()
    c.header('x-audit-count', String(this.log.entries.length))
  }
}

export function audit(): Plugin {
  return { name: 'audit', providers: [AuditLog], middleware: [AuditHeader] }
}
```

An entry is a Hono middleware function or a class with `use(c, next)`, as in the
application's own `middleware`. The order for every request is:

1. each plugin's `aroundRequest`,
2. the access log, when the app has `accessLog`,
3. the application's `middleware`, as listed,
4. each plugin's `middleware`, in the order of `plugins`,
5. the controller's and the route's `@Use()` middleware, then guards, validation and the
   handler.

So a plugin's middleware can read what the application's set, such as the request id. It
runs for every request the app answers: controller routes, plain Hono routes, the health
endpoint and a `404`.

**The application can move it.** A middleware that the application lists in its own
`middleware` runs where the application put it, and is not added a second time. That is
for a plugin whose middleware must run early, for example before `compress()`:

```ts
import { AuditHeader, audit } from 'hino-audit'
import { compress } from 'hono/compress'

const app = await createApp({
  controllers,
  middleware: [AuditHeader, compress()], // AuditHeader first, and only here
  plugins: [audit()],
})
```

The comparison is by identity. So export the class or the function the plugin uses, and
when the plugin makes its middleware in a function (`cors()` returns a new one each
time), make it once and export that one.

## Steps of a route

Middleware runs for every request. What a plugin does for some routes only, or behind their
guards, it returns from `route`, which is asked about each row of the route table at boot. A
route it returns nothing for is built as if the plugin were not there:

```ts
import { createDecorator, type Plugin } from 'hinojs'

export const Audited = createDecorator<string>()

export function audit(): Plugin {
  return {
    name: 'audit',
    route(route, app) {
      const action = route.metadata.get(Audited.KEY)
      if (action === undefined) return undefined
      return {
        before: async (c, next) => {
          await next()
          app.logger.info('audited', { action, status: c.res.status })
        },
        afterGuards: (c) => {}, // throw to refuse the request
        afterValidation: (c, { params, body }) => {}, // the same, with the validated input
        problems: { 429: 'Too many requests' }, // for the OpenAPI document
      }
    },
  }
}
```

- **`before`** is Hono middleware in front of the route's own: `@Use()`, the body limit and
  the guards. It sees the requests that a guard refuses.
- **`afterGuards`** runs once the guards have let the request pass, before validation.
- **`afterValidation`** runs right before the handler, with the input that the handler gets; see
  [The validated input](#the-validated-input).
- The plugin is asked for each mounted router too, and with `guardUnknownPaths` for each
  place where guards answer for paths without a route. Such a row has the method `ALL` and
  the `handlerName` `(mounted router)` or `(no route)`.

It is not a guard: `requireGuards` and `route.guards` do not see it.

### The validated input

`afterValidation(c, input)` has the `params`, `query`, `headers`, `cookies` and `body` of the
request, after the route's schemas. This plugin notes who changed what, once the handler has
succeeded:

```ts
import { createDecorator, type Plugin, type ValidatedInput } from 'hinojs'
import type { Context } from 'hono'

export const Logged = createDecorator<string>()

export function changes(write: (action: string, params: unknown, body: unknown) => void): Plugin {
  return {
    name: 'changes',
    route(route) {
      const action = route.metadata.get(Logged.KEY)
      if (typeof action !== 'string') return undefined
      const inputs = new WeakMap<Context, ValidatedInput>()
      return {
        before: async (c, next) => {
          await next()
          const input = inputs.get(c)
          if (input && c.res.ok) write(action, input.params, input.body)
        },
        afterValidation: (c, input) => void inputs.set(c, input),
      }
    },
  }
}
```

- The parts are `unknown`: a plugin does not know the schemas of the routes. Narrow them, or
  check them with a schema of the plugin.
- It is the object that the handler gets, not a copy, and the body is not read a second time. **Do
  not change it.** Copy what you keep for longer than the request, and leave out what is secret.
- `body` is `undefined` on a route without a `body` schema: Hino does not read that body, and the
  handler may still want to. The other parts are there without a schema, as the request has them.
- It does not run for a request that the validation refuses, nor for a mounted router, which has
  no validation. What it throws refuses the request, and the handler does not run.

## Around the work of the app

Three fields let a plugin see everything the app does, as tracing must. `hinojs/otel` is made of
them. Without a plugin that has them they cost nothing.

```ts
import type { Plugin } from 'hinojs'

export function timing(): Plugin {
  const report = (name: string, start: number) => console.log(name, performance.now() - start)
  return {
    name: 'timing',
    async aroundRequest(c, next, app) {
      const start = performance.now()
      await next()
      app.whenRequestEnds(c, () => report(`${c.req.method} ${app.routePattern(c)}`, start))
    },
    async aroundWork(work, run) {
      const start = performance.now()
      try {
        return await run()
      } finally {
        report(`${work.kind} ${work.name}`, start)
      }
    },
    logFields: () => ({ pid: process.pid }),
  }
}
```

- **`aroundRequest`** watches a request and does not answer it: what it returns is ignored. The
  application cannot move it. Most plugins want [`middleware`](#middleware). Everything of the
  request runs inside, also `onRequestEnd`. `next()` does not wait for an `@Sse()` stream:
  `app.whenRequestEnds(c, done)`, called after `next()`, calls `done` when that is over too, with
  the error if the stream failed.
- **`app.routePattern(c)`** is the pattern of the route that the request is for, `/users/:id`,
  or `undefined`. It can be asked before the route is reached.
- **`aroundWork`** calls `run` once and returns what it returns, or throws what it throws.
  `work.kind` is `queue.add`, `queue.job`, `schedule.run`, `event.listener`, `event.emit` (an event
  is written to the [outbox](outbox.md)) or `socket.message`, and `work.name` the name of the queue,
  the job or the event, or the route and the event of a socket. `work.detached` is true for what a timer or a
  message started. What is put in `work.headers` in `queue.add` is in the `work.headers` of that
  job's `queue.job`, also in another process, and so it is from `event.emit` to `event.listener`.
- **`logFields`** may return nothing. Fields that a line has already win.
- With several such plugins the first in `plugins` is the outermost.
- **None of them can break the app.** When one throws, or does not call `next` or `run`, Hino
  writes an error line with the plugin's name, and the request or the work goes on with its own
  result. A second call of `next` or `run` is refused, so nothing runs twice. A line whose
  `logFields` throw is written without them. A plugin that waits for ever still holds its work.

## Mounted routers

`mount` on a plugin is the app's own [`mount`](controllers.md#a-router-behind-guards): plain
Hono routers under the app's prefix, behind guards or `public`, listed in `app.mounts()`.
They come after the app's own. A `router` that is a function runs at boot and can
`inject()` what the plugin provides. `hinojs/brace-auth` mounts its sign-in routes so.

## What a plugin does not get

- **No guards of its own.** Which guards protect every route is read in one place, the
  application's `guards`. Export a guard class, and let the application list it there or
  in `@UseGuards()`.
- **No way to add methods to `app`.** A token is the typed way to reach what a plugin
  provides: `app.get(AuditLog)`.
- **No dependencies between plugins.** A plugin that needs another checks for its token
  in `setup` and says what to add: `if (!app.container.has(EventBus)) throw new Error(...)`.

A route outside the application's prefix, guards and route table, such as a documentation
page, is added in `setup` with `app.hono.get(path, handler)`.

## Testing a plugin

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('records the decorated method', async () => {
  const app = await createTestApp({ controllers: [AccountController], plugins: [audit()] })
  await app.request('/accounts/7/close')
  expect(app.get(AuditLog).entries).toEqual(['account.closed'])
  await app.close() // runs the plugin's stop
})
```

Test the plugin with and without the plugins it works with, such as `events()`.

## Packaging a plugin

- `hinojs` is a **peer dependency**, not a dependency: two copies of Hino in one application
  are two sets of metadata keys and two `Logger` classes, and nothing is found.
- Use what `hinojs` and its subpaths export. A name that starts with `_` is internal and
  changes without notice.
- Compile with standard decorators (no `experimentalDecorators`), as an application does.
- The tested example is the [plugin example](../examples/plugin/app.ts).

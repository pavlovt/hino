# Writing a plugin

Most of what extends an application is not a plugin. Choose the smallest thing that does
the job:

| You want | Write | Example |
|---|---|---|
| something that services inject | a provider: a class with `@Injectable()`, or a token with a factory | a mail client, a feature-flag service |
| a decorator that marks a class or a method, read by your own code | `createMetaKey` and the metadata functions | `@Roles()`, `@Cacheable()` read by a guard or middleware |
| something that must see the whole application, or start and stop with it | a plugin | a scheduler, a queue consumer, a documentation endpoint |

`schedule()`, `events()`, `queues()` and `openapi()` are plugins, and they use nothing that
your own plugin cannot use.

## The interface

```ts
import type { App, Plugin } from 'hino'

export function audit(options: { keep?: number } = {}): Plugin {
  return {
    name: 'audit',
    providers: [AuditLog],
    controllers: [AuditController],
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
| `mapError` | asked for each error, after the application's own `mapError`, in the order of `plugins` | turning the errors the plugin throws into HTTP errors |
| `setup(app)` | once every singleton exists and the routes are registered; before the bootstrap hooks | looking at the application: collect decorated methods, add a plain route to `app.hono` |
| `start(app)` | after the bootstrap hooks | starting timers and consumers: the application is ready |
| `stop(app)` | first when the app closes, plugins in reverse order | stopping what `start` began, and waiting for work in flight |

A plugin that fails in `setup` or `start` stops the boot, and what was created is closed.
A plugin that fails in `stop` is logged, and the others still stop.

## A decorator that the plugin reads

A decorator stores a value under a key, and `setup` finds every method that has one:

```ts
import { type Class, createMetaKey, getMembersWith, type MemberContext, type Plugin, setMemberMeta } from 'hino'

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
- `getMembersWith` also finds methods that a class inherits.
- For metadata on a route, there is no need to go through instances: `app.routes()` has
  each route's `metadata`, set with `@SetMetadata()` or `createDecorator()`.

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
import { createEvent, EventBus } from 'hino/events'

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
in your plugin's documentation. `hino/queue` works this way with
[`JobFailed`](queues.md#failures).

## What a plugin does not get

- **No middleware or guards of its own.** Order matters for both, and only the
  application knows it: tracing belongs after the request id, an auth check before a rate
  limit. Export a middleware or guard class, and let the application list it in
  `createApp({ middleware })`, `@Use()` or `guards`.
- **No way to add methods to `app`.** A token is the typed way to reach what a plugin
  provides: `app.get(AuditLog)`.
- **No dependencies between plugins.** A plugin that needs another checks for its token
  in `setup` and says what to add: `if (!app.container.has(EventBus)) throw new Error(...)`.

A route outside the application's prefix, guards and route table, such as a documentation
page, is added in `setup` with `app.hono.get(path, handler)`.

## Testing a plugin

```ts
import { createTestApp } from 'hino/testing'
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

- `hino` is a **peer dependency**, not a dependency: two copies of Hino in one application
  are two sets of metadata keys and two `Logger` classes, and nothing is found.
- Use what `hino` and its subpaths export. A name that starts with `_` is internal and
  changes without notice.
- Compile with standard decorators (no `experimentalDecorators`), as an application does.
- The tested example is in `examples/plugin`.

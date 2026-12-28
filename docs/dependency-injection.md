# Dependency injection

## Services

Any class with `@Injectable()` can be injected. It is created the first time something
needs it and then reused.

```ts
import { Injectable, inject } from 'hinojs'

@Injectable()
class Database {
  query(sql: string) {}
}

@Injectable()
class UserService {
  private db = inject(Database)
}
```

`inject()` works in a field initialiser, in a constructor and inside a `useFactory`
function. Anywhere else it throws, because Hino is not creating anything at that moment.
Classes that Hino creates take no constructor arguments.

Every singleton controller is created when the app boots, and so is everything reachable
from one. A missing provider or a circular dependency is therefore a boot error, with the
chain that led to it. A request-scoped controller is created for each request, so there the
same mistake is a `500` on the first request:

```
hino: no provider for Mailer (needed by UserController -> UserService).
hino: circular dependency: A -> B -> A.
```

## Tokens

For things that are not classes, create a token. A token with a `factory` provides itself.

```ts
import { createToken } from 'hinojs'

export const CLOCK = createToken<() => number>('CLOCK', { factory: () => Date.now })

@Injectable()
class Invoices {
  private now = inject(CLOCK)
}
```

## Providers

`createApp({ providers })` takes the cases a decorator cannot express:

```ts
const app = await createApp({
  controllers,
  providers: [
    { provide: API_URL, useValue: 'https://api.example.com' },
    { provide: Mailer, useClass: SmtpMailer },
    { provide: Database, useFactory: async () => connect(inject(Env).DATABASE_URL) },
    { provide: Cache, useExisting: RedisCache },
    CleanupJobs, // a class nothing injects, created anyway
  ],
})
```

- A later provider for the same token replaces an earlier one. This is how
  [tests](testing.md) swap services.
- An async `useFactory` is awaited at boot, in the order of the list. List it before the
  providers that inject it. Only a singleton can have one: with `scope: Scope.REQUEST` or
  `Scope.TRANSIENT` nothing would await it, so an `async` factory there stops the boot.
- `{ useClass }` and `{ useFactory }` take a `scope` too:
  `{ provide: Tenant, scope: Scope.REQUEST, useFactory: () => tenantOf(inject(CONTEXT)) }`.
- `inject(Token, { optional: true })` returns `undefined` when nothing provides the token.

## Lists of providers

Some tokens stand for a list that several parts of an application add to: checks to run,
exporters, handlers for a kind of file. Give each provider `multi: true`, and take the
list with `injectAll()`:

```ts
import { createApp, createToken, Injectable, injectAll } from 'hinojs'

interface Exporter {
  format: string
  write(rows: unknown[]): string
}
const Exporters = createToken<Exporter>('Exporters')

@Injectable()
class ExportService {
  private exporters = injectAll(Exporters) // Exporter[]

  formats = () => this.exporters.map((exporter) => exporter.format)
}

const app = await createApp({
  controllers,
  providers: [
    { provide: Exporters, useClass: CsvExporter, multi: true },
    { provide: Exporters, useClass: JsonExporter, multi: true },
    { provide: Exporters, useFactory: () => new PdfExporter(inject(Env).FONT_PATH), multi: true },
  ],
})
```

- The list is in the order of `providers`. A token nobody provided gives an empty list.
- Each entry is a provider like any other: it has a scope, an async factory is awaited at
  boot, and its lifecycle hooks and `checkHealth()` run.
- A token is one provider or a list, not both: `multi: true` on some of a token's providers
  and not on others stops the boot. So does `inject()` of a list, and `injectAll()` of a
  single provider.
- Outside a class, `app.getAll(Token)` returns the list.

## Two services that need each other

```text
hino: circular dependency: OrderService -> CustomerService -> OrderService.
```

Most of the time the fix is a third class that holds what both need. Where the two really
call each other, one side asks with `inject.lazy()`. It returns a getter, and the other
class is looked up when the getter is first called, by which time both exist:

```ts
@Injectable()
class OrderService {
  private customers = inject.lazy(CustomerService) // () => CustomerService

  ownerOf(orderId: number) {
    return this.customers().find(orderId)
  }
}

@Injectable()
class CustomerService {
  private orders = inject(OrderService)

  find(id: number) {
    return { id }
  }
}
```

The boot still checks what it can: a missing provider is an error when the class is
created, and a singleton still cannot reach a request-scoped provider. Call the getter in
a method, not in the constructor or a field initialiser, where it would be the same cycle.
This is Nest's `forwardRef()`.

## Scopes

```ts
import { Injectable, Scope } from 'hinojs'

@Injectable({ scope: Scope.REQUEST })
class CurrentUser {
  private c = inject(CONTEXT) // the Hono context of this request
  readonly id = this.c.req.header('x-user-id')
}
```

| Scope | Lifetime | Cost |
|---|---|---|
| `Scope.DEFAULT` | one per app, created at boot | none per request |
| `Scope.REQUEST` | one per request, created on first use | one object per request |
| `Scope.TRANSIENT` | a new one for every `inject()` | one object per injection |

A singleton cannot inject a request-scoped provider, because it would keep the first
request's instance forever. Hino reports this instead of allowing it. Two ways to reach a
request-scoped provider. Make the controller request-scoped:

```ts
@Controller('me', { scope: Scope.REQUEST })
class MeController {
  private user = inject(CurrentUser)
}
```

Or keep the controller a singleton and resolve inside the handler:

```ts
@Controller('me')
class MeController {
  private app = inject(App)

  @Get()
  me(_input: Input, c: Context) {
    return { id: this.app.resolve(CurrentUser, c).id }
  }
}
```

In a guard, use `context.get(CurrentUser)`.

### The end of a request

A request-scoped provider that holds something for the request, such as a database
connection or a transaction, gives it back in `onRequestEnd`:

```ts
import { Injectable, inject, type OnRequestEnd, Scope } from 'hinojs'

@Injectable({ scope: Scope.REQUEST })
class Connection implements OnRequestEnd {
  readonly client = inject(Pool).take()

  async onRequestEnd(error?: unknown) {
    if (error) await this.client.rollback() // whatever the request left open
    this.client.release()
  }
}
```

Use it to give things back, not for work that can fail: the response is already built, so
a failure here cannot change it. Commit a transaction in the handler or in middleware
after `next()`.

- It is called once, when the handler and all middleware have finished and before the
  response is sent. The response waits for it.
- `error` is what the handler, a guard, the validation or middleware threw, also when it
  is an `HttpException` such as a 404. After a success it is `undefined`.
- Providers are called last created first, so a provider is still usable in the
  `onRequestEnd` of everything that injected it.
- A hook that throws is logged; the others still run and the response is not changed.
- After the end, a provider with the hook can no longer be created: in the `onRequestEnd` of another one, in
  `whenRequestEnds()` or after `next()` in `aroundRequest`. Nobody would call its hook, so to resolve it there
  throws. One that the request has created already is still returned, and one without the hook is created.
  The callback of `stream()` runs after the end too: resolve what it needs in the handler, in front of
  `stream()`. What `mapError` or the globals of an error page, also that of an unknown path, resolve is created,
  and gets its hook when the answer is built. With Hono middleware on the instance (`app.hono.use()`) in an app
  without `middleware`, nothing ends the request of an unknown path: list that middleware in `middleware` of
  `createApp()`.
- On an [`@Sse()` stream](streaming.md) it is called when the stream ends. For a `Response` that streams, such
  as one of Hono's `stream()` or `streamSSE()`, it is called when the handler or the router has returned the
  `Response`, while the stream still runs. What such a stream needs must not be given back there: give it back in
  the stream's own callback.
- Only request-scoped providers get it. A request that created none calls nothing.

It covers controller routes and mounted routers, and every request when the app has `middleware`. A plain
Hono route added to `app.hono` in an app without `middleware` is outside it. An app that is
mounted in another one leaves the end to the `middleware` of that one.

## Built-in providers

| Token | Value |
|---|---|
| `App` | the application |
| `Logger` | the logger passed to `createApp`, or the default JSON console logger |
| `CONTEXT` | the Hono context; request scope only |

## Example

The [dependency-injection example](../examples/dependency-injection/app.ts) has every provider shape, a list under one
token, a request-scoped object and two services that need each other, with a test.

All the examples are described in [Examples](examples.md).

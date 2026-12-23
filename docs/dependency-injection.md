# Dependency injection

## Services

Any class with `@Injectable()` can be injected. It is created the first time something
needs it and then reused.

```ts
import { Injectable, inject } from 'hino'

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

Every controller is created when the app boots, and so is everything reachable from one.
A missing provider or a circular dependency is therefore a boot error, with the chain that
led to it:

```
hino: no provider for Mailer (needed by UserController -> UserService).
hino: circular dependency: A -> B -> A.
```

## Tokens

For things that are not classes, create a token. A token with a `factory` provides itself.

```ts
import { createToken } from 'hino'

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
  providers that inject it.
- `inject(Token, { optional: true })` returns `undefined` when nothing provides the token.

## Scopes

```ts
import { Injectable, Scope } from 'hino'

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
request-scoped provider:

```ts
// 1. Make the controller request-scoped.
@Controller('me', { scope: Scope.REQUEST })
class MeController {
  private user = inject(CurrentUser)
}

// 2. Keep the controller a singleton and resolve inside the handler.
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

## Built-in providers

| Token | Value |
|---|---|
| `App` | the application |
| `Logger` | the logger passed to `createApp`, or the default JSON console logger |
| `CONTEXT` | the Hono context; request scope only |

# Authentication: who the caller is

`hinojs/auth` answers one question, "who sent this request?", and has the two guards that
use the answer. It stores no users, checks no passwords and issues no tokens: an
**authenticator** is the place where a token check, or a library that keeps users, comes in.

| Part | What it does |
|---|---|
| an authenticator | says who the caller is, or that there is none |
| `SignedIn` | a guard: `401` without a caller |
| `RolesGuard` | a guard: checks `@Roles()` against the caller's roles |
| `callerKey<T>()` | the typed key a handler reads the caller with |
| `signedInAs()` | puts a caller in the authenticator's place in a test |

[Guards and access rules](guards.md) explains guards, `@Public()`, `@Roles()` and
`requireGuards`, which this builds on.

## JSON Web Tokens

`jwtAuth()` from `hinojs/auth/jwt` is an authenticator over Hono's own `verify()`. The caller
is the token's payload.

```ts
import type { Context } from 'hono'
import { sign } from 'hono/jwt'

interface Claims {
  sub: string
  role: 'admin' | 'member'
  exp: number
}
export const Caller = callerKey<Claims>()

@Controller()
class AccountController {
  private env = inject(Env)
  private users = inject(UserService)

  @Public()
  @Post('login', login)
  async login({ body }: Input<typeof login>) {
    const user = await this.users.check(body.email, body.password) // your users, your hash
    const claims: Claims = { sub: user.email, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 }
    return { token: await sign({ ...claims }, this.env.JWT_SECRET, 'HS256') }
  }

  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c) // Claims
  }

  @Roles('admin')
  @Get('audit')
  audit() {}
}

const app = await createApp({
  controllers: [AccountController],
  plugins: [
    jwtAuth<Claims>({
      secret: () => inject(Env).JWT_SECRET,
      alg: 'HS256',
      roles: (claims) => [claims.role],
    }),
  ],
  guards: [SignedIn, RolesGuard], // every route that is not @Public()
  requireGuards: true,
})
```

| Option | |
|---|---|
| `secret` | the key the tokens are verified with. A function runs once at boot and can `inject()`, so the key comes from the checked configuration |
| `alg` | the algorithm, required as in Hono. A token signed with another one is refused |
| `cookie` | also read the token from this cookie, when there is no `Authorization` header. A browser sends a cookie with requests that another site starts, so add `csrf()` of `hono/csrf` to the app's `middleware` with it |
| `verify` | the other checks of Hono's `verify()`: `iss`, `aud`, `typ` and the rest |
| `roles` | which roles a caller has, for `RolesGuard` |

- The token is read from `Authorization: Bearer <token>`.
- No token, a forged one, an expired one and one of another algorithm are all "no caller":
  a `401` with `WWW-Authenticate: Bearer` on a guarded route.
- `jwtAuth()` reads tokens and issues none. Sign them with `sign()` from `hono/jwt` in your
  login route, as above.

The [auth-jwt example](../examples/auth-jwt/app.ts) is this as a tested app.

### Tokens of an identity provider

A provider such as Auth0, Clerk, Cognito, Keycloak or Entra ID signs its tokens with a
private key and publishes the public ones as a JWKS, a list of keys that each have a
`kid`. Give `jwks` in the place of `secret` and `alg`:

```ts
jwtAuth<Claims>({
  jwks: {
    url: () => inject(Env).JWKS_URL, // https://issuer.example/.well-known/jwks.json
    algorithms: ['RS256'],
  },
  verify: { iss: 'https://issuer.example/', aud: 'my-api' },
  roles: (claims) => claims.roles,
})
```

The key is the one with the token's `kid`. The keys are fetched with the first token, not
at boot, and kept for ten minutes. A `kid` that the list does not have fetches it again, so
a key that the provider rotated in is found at once.

| `jwks` | |
|---|---|
| `url` | where the keys are published. A function runs once at boot and can `inject()` |
| `keys` | keys you have already, beside those of `url` or in their place |
| `algorithms` | the algorithms a token may be signed with. Required. Only asymmetric ones: a token signed with `HS256` is refused |
| `cacheFor` | milliseconds the fetched keys are used. Default 10 minutes |
| `cooldown` | milliseconds between two fetches for an unknown `kid`, so that made-up tokens do not become requests to the provider. Default 30 seconds |
| `timeout` | milliseconds a fetch may take. Default 5000 |
| `fetch` | the `fetch` to use, for a proxy or a test |

- A provider that does not answer: the keys it gave before are still used, and a warning
  is logged. With no keys yet, the request is a `500`, since nobody can be told from
  anybody.
- Set `verify.iss` and `verify.aud`. Without them a token that the same provider signed
  for another application is a caller here.

## Your own authenticator

An authenticator has one method. It returns the caller, or `null` when there is none.

```ts
interface User {
  id: number
  roles: string[]
}

const app = await createApp({
  controllers,
  plugins: [
    auth<User>({
      // Runs once at boot, so it can inject.
      authenticator: () => {
        const sessions = inject(SessionService)
        return {
          challenge: 'Bearer', // the WWW-Authenticate header of the 401; optional
          authenticate: (c) => sessions.userFor(c.req.header('authorization')),
        }
      },
      roles: (user) => user.roles,
    }),
  ],
  guards: [SignedIn, RolesGuard],
})
```

- **Return `null`, do not throw**, when the credentials are missing, wrong or expired. A
  public route can ask for the caller too, and there a bad token is an anonymous request,
  not an error. The guard turns `null` into the `401`.
- `authenticate` may be async, and the caller may be any value: a user row, a session, a
  token's claims.
- An application has one authenticator. Two plugins that bring one stop the boot.

## When the caller is read

The authenticator is asked **when a guard asks, and once for a request**, however many
guards ask. There is no middleware. So a `@Public()` route, the health endpoint and a `404`
read no token and make no query, and an application without `hinojs/auth` pays nothing.

## The caller in a handler

```ts
export const Caller = callerKey<User>()

@Controller('account')
class AccountController {
  private auth = inject(Auth)

  // A guarded route: the guard has run, so the caller is there.
  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c) // User
  }

  // A public route: no guard has run, so the handler asks.
  @Public()
  @Get('greeting')
  async greeting(_input: Input, c: Context) {
    const user = await this.auth.find(c, Caller) // User | undefined
    return { text: user ? `Hello again, #${user.id}` : 'Hello' }
  }
}
```

- `callerKey<T>()` takes the type that your authenticator returns. Make it once and export
  it.
- `Caller.get(c)` throws when no guard has run for the route. That is a `500` whose log
  names the key, and it means a `@Public()` route should use `find`.
- `inject(Auth)` has `caller(c)` (the caller or `null`), `find(c, Caller)` (with the type)
  and `require(c)` (the caller, or the `401`). Each asks the authenticator only if nothing
  has asked yet for this request.

## Roles

`@Roles('admin')` on a route or a controller records what is needed, and `RolesGuard`
compares it with what the `roles` option returns for the caller. One role in common is
enough. `roles` returns an array; anything else, such as a claim that is one text, is a `500`
with the reason in the log, and nobody passes.

| The caller | Answer |
|---|---|
| has one of the roles | passes |
| has none of them | `403` |
| is missing | `401` |

A route without `@Roles()` passes `RolesGuard`, so it can be listed for the whole app.

Two mistakes stop the boot, so that `@Roles()` is never ignored without a word:

- `RolesGuard` is used and `roles` was not given.
- `roles` was given and a route has `@Roles()`, but `RolesGuard` is not among its guards.
  The error lists the routes.

For rules other than roles, write a guard of your own with `createDecorator`, as in
[Guards](guards.md#roles-and-other-metadata), and read the caller with `Caller.get(context.c)`.
An application that checks roles with its own guard leaves `roles` out, and nothing is
checked at boot.

## Tests

`signedInAs()` returns an override that puts a caller in the authenticator's place. A test
signs no token and needs no user in a database.

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('an admin reads the audit log', async () => {
  const app = await createTestApp({ ...options, overrides: [signedInAs({ id: 1, roles: ['admin'] })] })
  expect((await app.request('/audit')).status).toBe(200)
})

test('nobody does not', async () => {
  const app = await createTestApp({ ...options, overrides: [signedInAs(null)] })
  expect((await app.request('/audit')).status).toBe(401)
})
```

For a test with several callers, pass a function of the request:

```ts
const app = await createTestApp({
  ...options,
  overrides: [
    signedInAs((c) => {
      const id = c.req.header('x-test-user')
      return id ? { id: Number(id), roles: id === '1' ? ['admin'] : [] } : null
    }),
  ],
})
```

The application's `roles` rule stays, so `@Roles()` is tested with the real rule. Test the
authenticator itself, such as a login route and its token, without `signedInAs()`.

## OpenAPI

The guards are ordinary guards, so the OpenAPI document marks their routes as it does for
any guard. Name the scheme once:

```ts
openapi({
  info: { title: 'Shop', version: '1.0.0' },
  securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  security: [{ bearer: [] }], // for every route that has guards
})
```

## With brace-auth

`braceAuthPlugin()` of `hinojs/brace-auth` is an authenticator over the sessions of
[brace-auth](https://github.com/pavlovt/brace-auth), which keeps accounts in SQLite, Postgres or
MySQL. It also mounts brace-auth's routes for the login, invites and two-factor login. See
[Sign-in with brace-auth](brace-auth.md).

## With better-auth

`betterAuthPlugin()` of `hinojs/better-auth` is an authenticator over better-auth's session.
It also serves better-auth's routes for sign-up, sign-in and the rest, so the application
has users and sessions without writing them.

```ts no-check
import { betterAuthPlugin, sessionKey } from 'hinojs/better-auth'

export const Session = sessionKey<ReturnType<typeof makeAuth>>() // { user, session }

const app = await createApp({
  controllers,
  plugins: [betterAuthPlugin({ auth: () => makeAuth(inject(Database).db) })],
  guards: [SignedIn, RolesGuard],
})
```

Everything on this page holds for it: the guards, `Session.get(c)` as the caller's key,
`inject(Auth).find(c, Session)` on a public route, and `signedInAs()` in a test. `@Roles()`
reads `user.role` of better-auth's `admin()` plugin. See
[Sign-in with better-auth](better-auth.md).

## What is not here

- **Users, passwords, sessions, OAuth, password reset.** Use a library that has them and
  make it the authenticator. For [better-auth](https://www.better-auth.com) that is done:
  see [With better-auth](#with-better-auth).
- **Several authenticators tried in turn**, such as a cookie for browsers and a key for
  programs. Write one authenticator that looks at both.
- **A `@CurrentUser()` parameter.** Hino has no parameter decorators: the handler reads
  `Caller.get(c)`.

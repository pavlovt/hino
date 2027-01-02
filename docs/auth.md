# Authentication: who the caller is

`hinojs/auth` answers one question, "who sent this request?", and has the two guards that
use the answer. It stores no users, checks no passwords and issues no tokens: an
**authenticator** is the place where a token check, or a library that keeps users, comes in.

| Part | What it does |
|---|---|
| an authenticator | says who the caller is, or that there is none |
| `SignedIn` | a guard: `401` without a caller |
| `RolesGuard` | a guard: checks `@Roles()` against the caller's roles |
| `definePermissions()` | gives `@Permission()`, for rules finer than roles, and the check of one record in a handler: see [Permissions](permissions.md) |
| `firstOf(a, b)` | one authenticator of several, such as API keys and tokens |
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
| `secret` | the key the tokens are verified with. A function runs once at boot and can `inject()`, so the key comes from the checked configuration. An empty one stops the boot |
| `alg` | the algorithm, required as in Hono. A token signed with another one is refused |
| `cookie` | also read the token from this cookie, when there is no `Authorization: Bearer` header. With such a header the cookie is not read, also when the header is malformed or empty. A browser sends a cookie with requests that another site starts, so add `csrf()` of `hono/csrf` to the app's `middleware` with it |
| `verify` | the other checks of Hono's `verify()`: `iss`, `aud`, `typ` and the rest. An `iss` or `aud` without a value, as from a missing variable, stops the boot: Hono would leave the check out. `iat` and `nbf` may be 30 seconds ahead of this machine's clock; `exp` is exact |
| `requireExp` | refuse a token without `exp`. Without it such a token is taken for as long as its key is, because Hono checks the time only when the token has one. Turn it on when your tokens always have an `exp` |
| `roles` | which roles a caller has, for `RolesGuard` |
| `permissions` | what a caller may do, for [`@Permission()`](permissions.md) |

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
a key that the provider rotated in is found at once. Only a token that names one of your
`algorithms` and a `kid` can cause that.

| `jwks` | |
|---|---|
| `url` | where the keys are published. It has to be `https://`, except on `localhost`, and a redirect is not followed: whoever can change the answer signs in as anybody. A function runs once at boot and can `inject()` |
| `allowHttp` | `true` takes an `http://` url from another machine, for a provider inside your own network without a certificate. The boot logs a warning with its host |
| `keys` | keys you have already, beside those of `url` or in their place |
| `algorithms` | the algorithms a token may be signed with. Required. Only asymmetric ones: a token signed with `HS256`, or with `none`, is refused. The key has to be one for that algorithm too: not one for encryption (`use: 'enc'`) or of another kind |
| `cacheFor` | milliseconds the fetched keys are used before they are fetched again. Default 10 minutes |
| `cooldown` | milliseconds between two fetches for an unknown `kid`, so that made-up tokens do not become requests to the provider, and after one that failed. Default 30 seconds |
| `timeout` | milliseconds a fetch may take. Default 5000 |
| `fetch` | the `fetch` to use, for a proxy or a test |

- A provider that does not answer: the keys it gave before are still used, however old, so that
  its outage does not sign everybody out. It is asked again after `cooldown`, and each try that
  fails is a warning in the log. Watch for it: a key that the provider has taken back meanwhile is
  taken until it answers. With no keys yet, the request is a `503`, since nobody can be told from
  anybody. The provider is asked again after a second, and each try that fails is one line in the log.
- Set `verify.iss` and `verify.aud`. Without them a token that the same provider signed
  for another application is a caller here. The boot logs a warning for each that is missing;
  some providers put no `aud` in their tokens, and then check what they have in its place.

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
- **While a WebSocket or an `@Sse()` stream is open, `authenticate` runs again** with every
  [`access.of(c)`](permissions.md#the-rule), to notice a session that has ended. It gets the headers of the
  request that opened it, for as long as it is open, and a cookie that it sets then is lost.
  - Extending a session in the database is fine there. **Giving a new token for the old one is not**: the
    client never gets it, and the old one, which comes again with the next question, is worth nothing.
  - For such credentials, and for those that are used up by asking, such as a ticket, add
    `once: (c) => true`: the caller then stays the one who opened it.
- An application has one authenticator. Two plugins that bring one stop the boot. For several
  kinds of credentials, make one of them with `firstOf()`.

## Several kinds of credentials

`firstOf()` makes one authenticator of several. `jwtAuthenticator()` is what `jwtAuth()` is made
of, without the plugin:

```ts
import { auth, callerKey, firstOf, type SelectiveAuthenticator } from 'hinojs/auth'
import { jwtAuthenticator } from 'hinojs/auth/jwt'

interface Machine {
  machine: string
}
export const Caller = callerKey<Claims | Machine>()

const apiKeys = (): SelectiveAuthenticator<Machine> => {
  const keys = inject(ApiKeyService)
  return {
    // Is there a key, right or wrong.
    has: (c) => c.req.header('x-api-key') !== undefined,
    authenticate: (c) => keys.machineOf(c.req.header('x-api-key')),
  }
}

const app = await createApp({
  controllers,
  plugins: [
    auth<Claims | Machine>({
      authenticator: () =>
        firstOf(apiKeys(), jwtAuthenticator<Claims>({ secret: () => inject(Env).JWT_SECRET, alg: 'HS256' })),
      roles: (caller) => ('machine' in caller ? ['machine'] : [caller.role]),
    }),
  ],
  guards: [SignedIn, RolesGuard],
})
```

- **The first whose credentials the request has decides alone.** Wrong ones are a `401`, also
  when the request has right ones of the next kind: it would else be signed in as somebody other
  than it asked for, and a key that has been revoked would go unnoticed.
- So each but the last needs `has(c)`: whether the request comes with its credentials, right or
  wrong. The last is asked when no other has any. When two share a header, `has` tells them
  apart. `jwtAuthenticator()` takes a bearer token for its own when it has the three parts of a
  JSON Web Token, so a session's bearer token goes on to the next.
- An authenticator that throws is a `500`. The next is not asked.
- **`crossSiteSafe(c)`**, which is optional, says that this request's credentials are in a header that no
  browser adds by itself: `crossSiteSafe: () => true` for the `x-api-key` above. The
  checks of requests from other sites of [better-auth](better-auth.md#requests-from-other-sites) and
  [brace-auth](brace-auth.md#requests-from-other-sites) refuse whoever does not say it. Never say it for a cookie or for Basic: a browser sends both by itself, also when another
  site started the request.
- The caller is one of theirs, a union, and `roles` and `permissions` are one rule for all.
- `WWW-Authenticate` has the challenge of each.
- `betterAuthPlugin()` and `braceAuthPlugin()` have routes and middleware besides their
  authenticator, so they stay in `plugins`. They give you their own authenticator to combine:

```ts no-check
betterAuthPlugin({
  auth: () => makeAuth(inject(Database).db),
  authenticator: (own) => firstOf(jwtAuthenticator<Claims>({ jwks, verify }), own),
  roles: (caller) => ('sub' in caller ? ['service'] : [caller.user.role]),
})
```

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

Three mistakes stop the boot, so that `@Roles()` is never ignored without a word:

- `RolesGuard` is used and `roles` was not given.
- `roles` was given and a route has `@Roles()`, but `RolesGuard` is not among its guards.
  The error lists the routes.
- A route has `@Roles()` and no guard that could read it: it has none, or only `SignedIn`,
  `@Permission()` and others of Hino's that do not. A guard of your own counts as one that may.

## Permissions

A role says who somebody is, a permission what they may do, and to which record. `@Permission('order',
'update')` in front of a route and `may.require('order', 'update', order)` in its handler ask one
function of your application, which is the `permissions` option of the auth plugin:
[Permissions: who may do what](permissions.md).

For rules other than roles and permissions, write a guard of your own with `createDecorator`, as in
[Guards](guards.md#roles-and-other-metadata), and read the caller with `Caller.get(context.c)`.
An application that checks roles with its own guard leaves `roles` out.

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

The application's `roles` and `permissions` stay, so `@Roles()` and `@Permission()` are tested with
the real rules. Test the
authenticator itself, such as a login route and its token, without `signedInAs()`.

## OpenAPI

The guards are ordinary guards, so the OpenAPI document marks their routes as it does for
any guard. Name the scheme once:

```ts
openapi({
  info: { title: 'Shop', version: '1.0.0' },
  securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
  security: [{ bearer: [] }], // for every route that has guards
  public: true, // everybody may read the document. Without it, only who the app's guards let in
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
- **A `@CurrentUser()` parameter.** Hino has no parameter decorators: the handler reads
  `Caller.get(c)`.

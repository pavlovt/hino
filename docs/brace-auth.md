# Sign-in with brace-auth

[brace-auth](https://github.com/pavlovt/brace-auth) keeps accounts, passwords, sessions,
two-factor login, invites, passkeys and sign-in with providers in SQLite, Postgres or MySQL, and
has Hono routers for them. `hinojs/brace-auth` puts it in a Hino application. The plugin does four things:

- it makes the brace-auth instance at boot, from the application's providers,
- it mounts brace-auth's routes under the app's prefix, open and listed in `app.mounts()`,
- it is the authenticator of [`hinojs/auth`](auth.md), so `SignedIn`, `RolesGuard`,
  `@Public()`, `@Roles()` and `signedInAs()` work with brace-auth's sessions,
- with cookie sessions, it refuses a request that another site started, for every route.

It does not wrap brace-auth's options: the application calls `createAuth()` itself. Hino does
not import brace-auth, so there is no version of it to match beyond **0.3.0 or later**, which
has `userOf(c)` and the session transport. This page is written for **0.5.0 or later**, where
everything that touches the database returns a promise; with 0.3 or 0.4, leave the `await`s
out. Hino is tried with 0.6.0. That version calls its table of API keys `auth_api_keys`, so an
application may have a table `api_keys` of its own. `createTables()` renames the old one. With
Drizzle's migrations, generate a migration, and make sure it renames the table instead of
dropping it, or the keys are lost. Read [Authentication](auth.md) first: this page is about
what brace-auth adds to it.

```powershell
pnpm add brace-auth
```

## Setup

brace-auth's configuration is a function of the database, in a file of its own that imports
nothing from Hino:

```ts no-check
// auth.ts
import type { DatabaseSync } from 'node:sqlite'
import { createTables } from 'brace-auth'
import { cookieSession, createAuth } from 'brace-auth/hono'

export interface User {
  id: string
  email: string
  role: string
}

export const makeAuth = async (db: DatabaseSync) => {
  await createTables(db)
  // a column of the application's own, once: ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
  return createAuth<User>(db, {
    issuer: 'My App',
    columns: ['role'],
    newAccount: (how) => ({ role: how.via === 'setup' ? 'admin' : 'member' }),
    me: (user) => ({ role: user.role }),
    // for a browser app that calls the API itself; leave it out for bearer tokens
    session: cookieSession(),
  })
}

export type AuthInstance = Awaited<ReturnType<typeof makeAuth>>
```

`db` is a SQLite connection here. For Postgres or MySQL it is `fromDrizzle(yourDrizzleDatabase)`
of `brace-auth/drizzle`, and nothing else on this page changes.

Two names carry the types of that instance to the rest of the application:

```ts no-check
// session.ts
import { braceAuthToken, userKey } from 'hinojs/brace-auth'
import type { AuthInstance } from './auth.js'

export const CurrentUser = userKey<AuthInstance>() // User
export const Accounts = braceAuthToken<AuthInstance>() // the instance, for a service
```

The application lists the plugin, and the guards of `hinojs/auth`:

```ts no-check
// app.ts
import { Controller, createApp, Get, type Input, inject, Roles } from 'hinojs'
import { RolesGuard, SignedIn } from 'hinojs/auth'
import { braceAuthPlugin } from 'hinojs/brace-auth'
import type { Context } from 'hono'

@Controller()
class AccountController {
  @Get('whoami')
  whoami(_input: Input, c: Context) {
    return CurrentUser.get(c) // { id, email, role }
  }

  @Roles('admin')
  @Get('audit')
  audit() {}
}

const app = await createApp({
  controllers: [AccountController],
  prefix: 'api',
  plugins: [
    braceAuthPlugin({
      // Runs once at boot, so the database comes from a provider. It may be async.
      auth: () => makeAuth(inject(Database).sql),
      roles: (user) => [user.role],
    }),
  ],
  guards: [SignedIn, RolesGuard], // every route that is not @Public()
  requireGuards: true,
})
```

`POST /api/auth/setup` makes the first account, `POST /api/auth/login` signs in, and
`/api/whoami` needs a session. `auth()` of `hinojs/auth` is not listed: the plugin is the
authenticator.

| Option | |
|---|---|
| `auth` | returns the instance, or a promise of it. Runs once at boot in an injection context. The plugin then waits for `auth.ready`, so an application whose database lacks a table does not start |
| `path` | where the routes go, under the app's `prefix`. Default `auth` |
| `routers` | more routers for the same path, made from the instance: see [Passkeys and providers](#passkeys-and-providers) |
| `roles` | which roles a user has, for `RolesGuard` and `@Roles()` |
| `permissions` | what a user may do, for [`@Permission()`](permissions.md) |
| `authenticator` | more kinds of credentials beside the sessions: `(own) => firstOf(jwtAuthenticator<Claims>({ … }), own)`, see [Several kinds of credentials](auth.md#several-kinds-of-credentials). Write it before `roles` and `permissions`, which then know both callers |
| `apiKeys` | take brace-auth's [API keys](#api-keys) beside its sessions, from `x-api-key` or `{ header }`. Default `false` |
| `crossSite` | `false` turns off the check of [requests from other sites](#requests-from-other-sites). Default `true` |
| `problems` | `true` answers brace-auth's refusals as [problem documents](#the-shape-of-a-refusal). Default `false` |
| `bodyLimit` | the largest body, in bytes, that the routes read. Default 100 KiB; `false` for none |

## Where the routes are

The routes are a mounted router ([A router behind guards](controllers.md#a-router-behind-guards)):
under the app's prefix, `public`, and in `app.mounts()`. So:

- `requireGuards` is satisfied, and the route table says what is open.
- The app's `middleware` runs in front of them: CORS, the access log, a request id.
- No guard runs for them. brace-auth's routes decide access themselves, and the login has to
  be open.
- With `guardUnknownPaths`, a path under `auth` that has no route is brace-auth's own `404`.

## Requests from other sites

A browser sends a cookie with requests that other sites start. With `cookieSession()`,
brace-auth can tell such a request (`auth.session.refuses(c)`), and its own routes refuse it.
The plugin asks the same question in front of **every** route of the application, your
controllers included: a `POST`, `PUT`, `PATCH` or `DELETE` that another site started is
answered `403` with the code `cross_site`.

- `GET` is never refused, so a `GET` route must not change anything.
- A request with a bearer token is not refused: a browser adds no such header by itself.
- A request that is not from a browser, such as a webhook or `curl`, passes.
- An API that pages of another origin are meant to call lists them: `cookieSession({ origins })`.
- A request with one of brace-auth's [API keys](#api-keys) is not refused when the key is right. A cookie
  beside it is not read.
- A route of the plugin's `routers` that ends in `/callback` is left to `createOAuth()`: Apple posts to it
  from its own site. A controller or another router with such a path is checked like any other.
- With bearer sessions there is nothing to check, and the plugin adds no middleware.

## Limits per address

brace-auth limits logins, sign-ups and links by the client's address too, but only when the
application tells it the address. Without `addressOf` most of those limits are skipped, and
what is left is the limit per email. Give it Hino's address:

```ts no-check
import { clientAddress, createApp } from 'hinojs'

createAuth(db, { /* ... */ addressOf: (c) => clientAddress(c) ?? null })
createApp({ trustProxy: 1, plugins }) // behind one proxy; leave `trustProxy` out without one
```

Do not read `X-Forwarded-For` yourself: its first entry is whatever the client sent. See
[Rate limiting](rate-limiting.md) for `trustProxy`, and for limits on your own routes.

## The shape of a refusal

brace-auth answers `{ "error": "invalid_credentials" }`. Hino answers a problem document. An
application whose client reads one shape turns the other into it:

- `problems: true` throws brace-auth's refusals as errors of the application: the status
  stays, the code is the `code` field, any other field (`retryAfter`, `issues`) is kept, and
  `renderProblem` sees it like any other error.
- Or keep brace-auth's shape for the whole API with a
  [`renderProblem`](errors.md) that answers `{ error }`, as brace-cms does.

## API keys

A program calls the application in a user's name with a key of brace-auth's. `apiKeys: true`
takes one from the `x-api-key` header, and `apiKeys: { header: 'x-token' }` from another:

```ts no-check
braceAuthPlugin({ auth: () => makeAuth(inject(Database).sql), apiKeys: true })
```

The guards and `CurrentUser` then work as they do for a session. What one key may do is the
application's rule. `apiKeyOf(c)` gives the key's record, and nothing for a session:

```ts no-check
import { apiKeyOf } from 'hinojs/brace-auth'

const scopes = apiKeyOf<AuthInstance>(c)?.data?.scopes
```

- A request with the header is its key's: a key that is unknown, has expired or belongs to a
  banned user is a `401`, whatever session comes with it.
- A key has all the rights of its user until the application checks `data`. The place for that is the
  rule behind `@Permission()`: see [Permissions](permissions.md#an-api-key-of-brace-auth).
- brace-auth's own routes take no key, so a key cannot change a password or make another key.
- `createAuth({ apiKeys: true })` is another thing: the routes with which users make keys.

## Requiring two-factor login

`twoFactorRequired` of `createAuth()` only reports that it is required. `TwoFactorReady` is the
guard that holds a user back until they have set it up:

```ts no-check
import { TwoFactorReady } from 'hinojs/brace-auth'

createApp({ controllers, plugins, guards: [SignedIn, TwoFactorReady, RolesGuard] })
```

Such a user gets `403` with the code `two_factor_setup` from the application's routes.
brace-auth's own routes are not behind guards, so the user can still reach
`/auth/two-factor/setup`.

With an [`authenticator`](auth.md#several-kinds-of-credentials) of your own beside brace-auth's,
`TwoFactorReady` lets its callers pass, since brace-auth has no account for them. The check of
[requests from other sites](#requests-from-other-sites) stays for them, since a browser may send their
credentials by itself too: a cookie, or Basic. A request passes it only when its authenticator says
with `crossSiteSafe(c)` that the credentials are in a header that no browser adds by itself, and they are
right. `jwtAuthenticator()` says so for `Authorization: Bearer`, and not for its cookie.

## Passkeys and providers

`createPasskeys()` and `createOAuth()` are routers of their own that use the instance. Give
them in `routers`, and they are mounted at the same path:

```ts no-check
braceAuthPlugin({
  auth: () => makeAuth(inject(Database).sql),
  routers: (auth) => [
    createOAuth(inject(Database).sql, { auth, providers, urls }).routes,
    createPasskeys(inject(Database).sql, { ...passkeyOptions(auth), session: auth.session }).routes,
  ],
})
```

## A service that uses the instance

```ts no-check
@Injectable()
class People {
  private accounts = inject(Accounts) // typed as your instance

  async find(email: string) {
    return await this.accounts.accountByEmail(email)
  }
}
```

## Tests

`signedInAs()` of `hinojs/auth` takes the place of the session, so a test of your own routes
signs nobody in:

```ts no-check
const app = await createTestApp({
  ...options,
  overrides: [signedInAs<User>({ id: '1', email: 'ada@example.com', role: 'admin' })],
})
expect((await app.request('/api/audit')).status).toBe(200)
```

A test of the sign-in itself uses a database in memory and brace-auth's real routes.

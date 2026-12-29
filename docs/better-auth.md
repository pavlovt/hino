# Sign-in with better-auth

[better-auth](https://www.better-auth.com) keeps users, passwords, sessions, OAuth and the
rest, and serves the routes for them. `hinojs/better-auth` puts it in a Hino application. The
plugin does four things:

- it makes the better-auth instance at boot, from the application's providers,
- it serves better-auth's own routes under its base path,
- it is the authenticator of [`hinojs/auth`](auth.md), so `SignedIn`, `RolesGuard`,
  `@Public()` and `@Roles()` work with better-auth's session,
- it answers an error of an `auth.api.*` call with that error's status.

It does not wrap better-auth's options. The application calls `betterAuth()` itself, so
every option, every plugin of better-auth and every inferred type stays.

```powershell
pnpm add better-auth @better-auth/drizzle-adapter
```

`better-auth` is an optional peer dependency of Hino, `>=1.7.0 <2.0.0`. This was written and
tested with better-auth 1.7.31. Read [Authentication](auth.md) first: this page is about
what better-auth adds to it.

## Setup

better-auth's configuration is a function of the database, in a file of its own that
imports nothing from Hino:

```ts no-check
// auth.ts
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'

export const makeAuth = (db: Parameters<typeof drizzleAdapter>[0], secret: string) =>
  betterAuth({
    secret,
    database: drizzleAdapter(db, { provider: 'pg' }),
    advanced: { database: { joins: true } }, // a session and its user in one query
    emailAndPassword: { enabled: true },
    plugins: [admin()],
  })

export type AuthInstance = ReturnType<typeof makeAuth>
```

Two names carry the types of that instance to the rest of the application:

```ts no-check
// session.ts
import { betterAuthToken, sessionKey } from 'hinojs/better-auth'
import type { AuthInstance } from './auth.js'

export const Session = sessionKey<AuthInstance>() // { user, session }
export const BetterAuth = betterAuthToken<AuthInstance>() // the instance, for a service
```

The application lists the plugin, and the guards of `hinojs/auth`:

```ts
// app.ts
import { Controller, createApp, Get, type Input, inject } from 'hinojs'
import { RolesGuard, SignedIn } from 'hinojs/auth'
import { betterAuthPlugin } from 'hinojs/better-auth'
import type { Context } from 'hono'

@Controller()
class AccountController {
  @Get('me')
  me(_input: Input, c: Context) {
    return Session.get(c).user // typed, with `role` from admin()
  }
}

const app = await createApp({
  controllers: [AccountController],
  plugins: [
    betterAuthPlugin({
      // Runs once at boot, so the database and the secret come from providers.
      auth: () => makeAuth(inject(Database).db, inject(Env).BETTER_AUTH_SECRET),
    }),
  ],
  guards: [SignedIn, RolesGuard], // every route that is not @Public()
  requireGuards: true,
})
```

Sign-up, sign-in, sign-out and every other route of better-auth are now served under
`/api/auth`, and `/me` needs a session. `auth()` of `hinojs/auth` is not listed: the plugin is
the authenticator.

The [better-auth example](../examples/better-auth/README.md) is this as a small tested project, with a database, a user's own
notes and an admin area.

| Option | |
|---|---|
| `auth` | returns the instance. A function, because it runs at boot in an injection context. May be async |
| `roles` | which roles a session has. Default: `user.role`, split at commas. `false` for a roles guard of your own |
| `permissions` | what a session may do, for [`@Permission()`](permissions.md) |
| `authenticator` | more kinds of credentials beside the sessions: `(own) => firstOf(jwtAuthenticator<Claims>({ … }), own)`, see [Several kinds of credentials](auth.md#several-kinds-of-credentials). Write it before `roles` and `permissions`, which then know both callers |
| `crossSite` | `false` turns off the check of [requests from other sites](#requests-from-other-sites). Default `true` |
| `bodyLimit` | the largest body, in bytes, that better-auth's routes read. Default 1 MiB. `false` for none |

## Why `makeAuth` is in a file of its own

better-auth's CLI loads the file with the configuration to write the database schema. It
cannot load a class with decorators, so that file imports nothing from Hino, and the CLI
calls `makeAuth` with a connection of its own:

```ts no-check
// auth.config.ts, for the CLI only
import { drizzle } from 'drizzle-orm/node-postgres'
import { makeAuth } from './auth.js'

// The CLI reads the configuration and does not connect, so neither value is used.
export const auth = makeAuth(drizzle('postgres://localhost/unused'), 'for-the-command-line-only')
```

```powershell
npx auth@latest generate --config auth.config.ts --output auth-schema.ts -y
```

The CLI writes Drizzle tables and `authRelations`. Spread `authRelations` after your own
`defineRelations()`, and migrate with Drizzle Kit as in [Database](database.md). The adapter
for Drizzle 1.0 is `@better-auth/drizzle-adapter/relations-v2`, a package beside
`better-auth`. It reads the tables from the database's relations, so it takes the `db` of
your `Database` provider as it is. With `joins`, it needs the relation `session.user`, which
`authRelations` has.

## better-auth's routes

The plugin reads the base path from the instance (`/api/auth`, or the `basePath` you gave
`betterAuth()`) and passes every `GET`, `POST`, `PUT`, `PATCH` and `DELETE` under it to better-auth.

- **They are outside the application's `prefix`, guards and route table.** better-auth's
  client and its callback URLs are built from its own base path, and its routes decide
  access themselves. So `requireGuards` does not look at them, and they are not in
  `app.routes()`, the OpenAPI document or the typed client.
- **The application's middleware runs for them**, so one `cors()` and the access log cover
  them.
- **Their responses are better-auth's**, not problem documents: `{ message, code }`, which
  its client reads.
- **They get a body limit.** better-auth reads a body of any size. Over the limit the answer
  is a `413` in better-auth's shape.
- The boot log has one line with the path.

To take one of these routes away, use better-auth's option `disabledPaths`, with the path without the base path:
`betterAuth({ disabledPaths: ['/sign-in/email'], ... })`. The route answers `404`, and `auth.api.signInEmail()` still
works. That is what you want when a controller or a resolver of yours signs people in.

## The session in a handler

```ts
declare const Session: CallerKey<{ user: { id: string; name: string } }>

@Controller('account')
class AccountController {
  private auth = inject(Auth)

  // A guarded route: SignedIn has read the session.
  @Get('me')
  me(_input: Input, c: Context) {
    return Session.get(c).user
  }

  // A public route: no guard has run, so the handler asks.
  @Public()
  @Get('status')
  async status(_input: Input, c: Context) {
    const session = await this.auth.find(c, Session)
    return { signedIn: session !== undefined, name: session?.user.name }
  }
}
```

`sessionKey<AuthInstance>()` is `callerKey()` of `hinojs/auth` with the type of better-auth's
session: `{ user, session }`, with the fields that the instance's plugins and
`additionalFields` add. Without `admin()`, `user.role` does not compile.

With better-auth's `bearer()` plugin, a client without cookies sends the token in
`Authorization: Bearer`. That needs no more code here: better-auth reads the same headers.

## When the session is read

**When a guard asks, and once for a request.** A `@Public()` route, the health endpoint and
a `404` make no query. better-auth's own guide for Hono reads the session in middleware,
for every request.

One read is two queries, or one with `advanced.database.joins`. better-auth's cookie cache
(`session.cookieCache`) makes it none for most requests. Its price: a session that was
revoked, or a user who was banned, stays valid until the cache's `maxAge` ends.

better-auth extends a session that is in use, and renews the cookie cache. It then has
cookies to send, and the plugin adds them to the response of the route. A cookie that the handler
sets or clears itself stays as it is, so signing out in a handler works. When a web framework's server
calls the API to render a page, the cookies have to go
[from that answer to the page's](web-frameworks.md#a-session-is-renewed-while-a-page-is-rendered).

While a WebSocket or an `@Sse()` stream is open, [`Access`](permissions.md#the-rule) reads the session again
with each call, and does not extend it: there is no response to send a cookie with. It passes over the
cookie cache, so a role that was changed or a session that was revoked counts with the next call, at the
price of a read each time. An instance without a `database` and a `secondaryStorage` has its session in
the cookie and nowhere else: there it stays as it was until it expires.

## Roles

`@Roles('admin')` works once better-auth's `admin()` plugin is listed and `RolesGuard` is
among the guards. The default rule reads `user.role`, which `admin()` keeps as one role or
several with commas (`admin,support`). A new user's role is `user`.

```ts
betterAuthPlugin({
  auth: () => makeAuth(inject(Database).db, inject(Env).BETTER_AUTH_SECRET),
  // Another rule. The session has its type, with no generic written.
  roles: ({ user }) => (user.emailVerified ? [user.role ?? 'user'] : []),
})
```

`roles: false` is for an application that checks `@Roles()` with a guard of its own.
Without it, a route with `@Roles()` that `RolesGuard` does not guard stops the boot, as in
[Authentication](auth.md#roles).

## Calling better-auth's endpoints

Every endpoint of better-auth is also a function, `auth.api.*`. A service gets the instance
with the token:

```ts no-check
@Controller('admin')
@Roles('admin')
class AdminController {
  private auth = inject(BetterAuth)

  @Post('users/:id/ban', ban)
  @HttpCode(204)
  async ban({ params }: Input<typeof ban>, c: Context) {
    // The request's headers go along, so better-auth knows the caller and checks it again.
    await this.auth.api.banUser({ body: { userId: params.id }, headers: c.req.raw.headers })
  }
}
```

There is no `try`. What better-auth refuses is an `APIError`, and the plugin answers it as
a problem document with better-auth's status and message, and its `code` as a field:

```json
{ "type": "about:blank", "title": "Not Found", "status": 404, "detail": "User not found", "code": "USER_NOT_FOUND" }
```

### Sign in from your own code

A call of `auth.api` sends no cookie by itself. With `returnHeaders: true` it gives the headers of better-auth's answer.
Add their cookies to your response with `append`, so that each `Set-Cookie` stays. The same works in a resolver, which has
the context as its second argument.

```ts
// The token with the type of your instance, so that `auth.api` has its endpoints.
const AppAuth = betterAuthToken<AuthInstance>()

@Controller('session')
@Public()
class SessionController {
  private auth = inject(AppAuth)

  @Post('', signIn)
  async create({ body }: Input<typeof signIn>, c: Context) {
    const { headers } = await this.auth.api.signInEmail({ body, headers: c.req.raw.headers, returnHeaders: true })
    for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true })
    return { ok: true }
  }
}
```

A call of `auth.api` is also not counted by [better-auth's rate limit](#the-rate-limit). To limit the tries, see
[counting in a service](rate-limiting.md#counting-in-a-service).

## Requests from other sites

A browser sends a cookie with requests that other pages start: with a `Lax` cookie, better-auth's
default, those of other subdomains of your site, and with `SameSite=None` those of any site. better-auth
checks the origin for its own routes. The plugin asks the same in front of **every** route of the
application: a `POST`, `PUT`, `PATCH` or `DELETE` with a cookie, that a page of another origin started, is
answered `403` with the code `cross_site`.

- **The origins that may are better-auth's**: its `baseURL` and `trustedOrigins`, a list with patterns or
  a function. A front end that can sign in from another origin is in it already.
- An old browser does not send `Sec-Fetch-Site`, and no browser sends it to a plain `http:` address. Then the
  `Origin` has to be this host's. A page of `http:` is refused when the app is reached by `https:`: it has
  TLS itself, or the proxy in front sends `X-Forwarded-Proto: https`. Let your proxy send it.
- `GET` is never refused, so a `GET` route must not change anything.
- A request without a cookie passes, such as a webhook or a form on another site that needs no session.
- A bearer token of better-auth's `bearer()` counts, and the cookie beside it does not.
- [Other credentials](auth.md#several-kinds-of-credentials) beside a cookie need `crossSiteSafe(c)`, and so does
  Basic, which a browser sends by itself.
- A route of yours under better-auth's base path is not refused with the `403`, since better-auth decides
  there. Such a request has no caller: a guarded route answers `401`. With `basePath: '/'` only the paths of
  better-auth's own endpoints are left to it, and your routes are answered `403` as everywhere.
- `advanced.disableCSRFCheck` is about better-auth's own routes. For yours it is `crossSite: false`.

## A browser on another origin

better-auth refuses a `POST` whose `Origin` it does not trust, as the plugin does for your routes, and trusts the origin of its
`baseURL`. For a front end on another origin, name it twice:

```ts
import { cors } from 'hono/cors'

// in betterAuth():
//   trustedOrigins: ['https://shop.example']

const app = await createApp({
  controllers,
  middleware: [cors({ origin: 'https://shop.example', credentials: true })],
  plugins: [betterAuthPlugin({ auth })],
})
```

`credentials: true` needs an explicit origin, not `*`. better-auth's routes need no
`csrf()`: the origin check is its own.

## The rate limit

better-auth limits requests to its routes by address, and sign-in more strictly. Three
things to know:

- It is on only when `NODE_ENV` is `production` at the time the module is loaded.
- **It counts requests to better-auth's own routes, and no call of `auth.api`.** A controller or a GraphQL resolver that
  calls `auth.api.signInEmail()` lets a client guess without end. Give that route a `@RateLimit()`, or
  [count the tries yourself](rate-limiting.md#counting-in-a-service).
- It counts in memory, so for one process. With [more than one instance](instances.md) give
  it a `rateLimit.storage`.

The app's own [`rateLimit()`](rate-limiting.md) counts requests to better-auth's routes too,
under its default limit, and answers there in the shape of better-auth's own errors. Leave
them out with its `skip` option if better-auth's is enough.

## OpenAPI

better-auth's routes are not in Hino's OpenAPI document. For the application's own routes,
name the session cookie as the scheme:

```ts
openapi({
  info: { title: 'Shop', version: '1.0.0' },
  securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'better-auth.session_token' } },
  security: [{ session: [] }], // for every route that has guards
})
```

The app's `guards` run in front of the document and its page. A browser sends the session cookie
there, so who is signed in can open them. `public: true` opens them to
[everybody](openapi.md#protecting-the-document).

Behind https the cookie is `__Secure-better-auth.session_token`. The instance has the name:
`(await auth.$context).authCookies.sessionToken.name`.

## Tests

For a test that is not about sign-in, `signedInAs()` of `hinojs/auth` is the session, and
better-auth is not asked:

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('a member does not see the admin area', async () => {
  const session = { user: { id: 'u1', name: 'Eve', role: 'user' } }
  const app = await createTestApp({ ...options, overrides: [signedInAs(session)] })
  expect((await app.request('/admin/users')).status).toBe(403)
})
```

Give it the fields that the routes under test read. The roles rule stays the plugin's.

For a test of sign-in itself, run the real better-auth: sign up through its route with
`app.request`, and send the cookie it sets.

```ts no-check
const origin = 'http://localhost:3000' // better-auth's baseURL: it refuses another origin
const signUp = await app.request('/api/auth/sign-up/email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin },
  body: JSON.stringify({ name: 'Ana', email: 'ana@example.com', password: 'correct horse battery' }),
})
const cookie = signUp.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')

expect((await app.request('/me', { headers: { cookie } })).status).toBe(200)
```

The database for such a test is PGlite through `memoryDatabase()` of
[`hinojs/drizzle`](repositories.md), as in `examples/better-auth`, or better-auth's
`memoryAdapter` when the application has no tables of its own.

## What is not here

- **One OpenAPI document** for both. better-auth's `openAPI()` plugin makes a document of
  its own, at its own path.
- **Organizations.** `@Roles()` reads `user.role`. For the roles of the organization plugin, give `roles`
  or `permissions` a rule that reads them. The roles of better-auth's access control go behind
  `@Permission()`: see [Permissions](permissions.md#better-auth).
- **A typed Hino client for better-auth's routes.** better-auth has a client of its own.

## Coming from `@thallesp/nestjs-better-auth`

| Nest | Hino |
|---|---|
| `AuthModule.forRoot({ auth })` | `betterAuthPlugin({ auth: () => makeAuth(...) })` in `plugins` |
| its global `AuthGuard` | `guards: [SignedIn]` |
| `@AllowAnonymous()` | `@Public()` |
| `@OptionalAuth()` | `@Public()`, and `inject(Auth).find(c, Session)` in the handler |
| `@Session()` as a parameter | `Session.get(c)` |
| `@Roles(['admin'])` | `@Roles('admin')` with `RolesGuard` |
| `AuthService`, `authService.api` | `inject(BetterAuth).api` |

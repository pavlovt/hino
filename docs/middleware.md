# Middleware

Hino builds no CORS, CSRF protection, security headers, compression, ETag, time limits or
token checks, and it will not. Hono has middleware for all of them, and Hino attaches any
Hono middleware to the app, to a controller or to one route. Do not look for a Nest
package (`helmet`, `@nestjs/throttler`, `app.enableCors()`, Passport): look in the table
below. What Hono does not have is a rate limiter: that one is
[Hino's own](rate-limiting.md).

## Where middleware goes

```ts
import { cache } from 'hono/cache'
import { cors } from 'hono/cors'
import { etag } from 'hono/etag'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { timeout } from 'hono/timeout'

@Controller('reports')
@Use(etag()) // every route of this controller
class ReportController {
  @Get()
  @Use(cache({ cacheName: 'reports', cacheControl: 'max-age=60' })) // this route only
  list() {}

  @Post('import')
  @Use(timeout(30_000))
  import() {}
}

const app = await createApp({
  controllers: [ReportController],
  // every request
  middleware: [requestId(), secureHeaders(), cors({ origin: 'https://app.example.com' })],
})
```

- **Order:** the access log (with `accessLog`), app middleware, the middleware that
  [plugins](plugins.md#middleware) bring, controller middleware, route middleware, then
  guards, validation and the handler. Several in one `@Use()` run left to right.
- **App middleware** runs for every request the app answers: controllers, the health
  endpoint, plugin routes such as the OpenAPI document, and a `404`.
- **`@Public()` skips guards, not middleware.** A token check attached with `@Use()` on a
  controller also rejects that controller's public routes.
- **Middleware is not a guard.** `requireGuards` and `app.routes()` do not see it. A route
  protected only by `jwt()` fails the boot under `requireGuards`, and the route table
  shows it as unprotected. See [Authentication](#authentication-middleware-and-a-guard-together).

A middleware on a controller can ask which route it runs for with `routeOf(c)`: see
[Which route the middleware runs for](controllers.md#which-route-the-middleware-runs-for).

## CORS belongs on the app

Before a request with a JSON body or an `Authorization` header, a browser sends a
preflight: an `OPTIONS` request to the same path. No controller route matches `OPTIONS`,
so `cors()` in `@Use()` on a controller never sees the preflight, and the browser refuses
the call. Put `cors()` in `createApp({ middleware })`.

For CORS on some paths only, wrap it with `except()`:

```ts
import { except } from 'hono/combine'
import { cors } from 'hono/cors'

const app = await createApp({
  controllers,
  // CORS for /public/... and for nothing else
  middleware: [except((c) => !c.req.path.startsWith('/public/'), cors())],
})
```

## Middleware that uses a service

A Hono middleware is a function, so it cannot `inject()`. Where middleware needs a
service, write a class with `use(c, next)`. It goes wherever a function goes.

```ts
import type { Context, Next } from 'hono'
import { Injectable, inject, type Middleware, Use } from 'hinojs'

@Injectable()
class Audit implements Middleware {
  private log = inject(AuditLog)

  async use(c: Context, next: Next) {
    await next() // the code after this line runs once the handler has answered
    this.log.write(c.req.method, c.req.path, c.res.status)
  }
}

@Controller('accounts')
@Use(Audit)
class AccountController {}
```

This is what Nest's interceptors and middleware classes become. See
[Controllers and routes](controllers.md#middleware-that-uses-a-service).

## Errors from middleware

Hino renders every error as `application/problem+json`, with one exception. Middleware
that throws Hono's `HTTPException` with a response of its own (`basicAuth`, `bearerAuth`,
`jwt`, `csrf`, `bodyLimit`, `ipRestriction`) sends that response as it is, usually plain
text. Middleware that throws without a response (`timeout`) is rendered as a problem
document.

Where the body must be a problem document, use the middleware's own error option and
throw one of Hino's exceptions:

```ts
import { getConnInfo } from '@hono/node-server/conninfo'
import { ForbiddenException } from 'hinojs'
import { ipRestriction } from 'hono/ip-restriction'

const officeOnly = ipRestriction(getConnInfo, { allowList: ['203.0.113.0/24'] }, () => {
  throw new ForbiddenException('This address is not allowed')
})
```

The size of a request body needs no middleware: more than 1 MiB is answered with a `413`
problem document, and `createApp({ bodyLimit })` and `@BodyLimit()` set another limit. See
[Validation and contracts](validation.md#body-size).

## Which middleware for which need

| Need | Middleware | Attach to | Notes |
|---|---|---|---|
| CORS | `cors()` from `hono/cors` | app | not a controller: see above |
| CSRF | `csrf()` from `hono/csrf` | app | for cookie sessions and HTML forms |
| Security headers | `secureHeaders()` from `hono/secure-headers` | app | what `helmet` does in Nest |
| Request id | `requestId()` from `hono/request-id` | app | read it with `c.get('requestId')` |
| Access log | none: `createApp({ accessLog: true })` | app | JSON lines with the request id; see [Logging](lifecycle.md#access-log) |
| Body size limit | none: `createApp({ bodyLimit })` and `@BodyLimit()` | app, controller or route | see [Body size](validation.md#body-size) |
| Rate limit | none: `rateLimit()` from `hinojs/rate-limit` and `@RateLimit()` | app, controller or route | a plugin, not middleware: see [Rate limiting](rate-limiting.md) |
| Time limit | `timeout(ms)` from `hono/timeout` | controller or route | answers `504`. For one call of a service: [`timeout()` of `hinojs/resilience`](resilience.md) |
| Compression | `compress()` from `hono/compress` | app | |
| ETag | `etag()` from `hono/etag` | controller or route | for `GET` routes |
| JWT | none: `jwtAuth()` from `hinojs/auth/jwt` | app | an authenticator, not middleware: see [Authentication](auth.md). For keys from a JWKS URL, its `jwks` option: see [Tokens of an identity provider](auth.md#tokens-of-an-identity-provider) |
| Fixed token or password | `bearerAuth()` from `hono/bearer-auth`, `basicAuth()` from `hono/basic-auth` | controller or route | enough for an admin page or the API docs page |
| Allow or deny addresses | `ipRestriction()` from `hono/ip-restriction` | app or controller | takes `getConnInfo` from `@hono/node-server/conninfo`; behind a proxy, `(c) => clientAddress(c) ?? ''` with [`trustProxy`](rate-limiting.md#the-clients-address) |
| `Server-Timing` header | `timing()` from `hono/timing` | app | |
| One of several, or all but some paths | `some()`, `every()`, `except()` from `hono/combine` | anywhere | |
| GraphQL | none: `graphql()` from `hinojs/graphql` | app | a plugin, not middleware: see [GraphQL](graphql.md), also for `@hono/graphql-server` |
| The context outside a handler | `contextStorage()` from `hono/context-storage` | app | uses `AsyncLocalStorage`; Hino itself does not |

One need has no answer in Hono on Node:

- **Response caching.** `cache()` from `hono/cache` uses the Cache API
  (`globalThis.caches`), which Node does not have, so on Node it does nothing. Send
  `Cache-Control` with `@Header()` and add `etag()`.

## Authentication: middleware and a guard together

For JSON Web Tokens, or a check of your own, use `hinojs/auth`: an authenticator reads the
credentials when a guard asks, so there is no middleware. See [Authentication](auth.md).

This part is for a Hono middleware that already does the check and that you want to keep,
such as `jwk()`. Middleware reads the token, a guard decides. `@Public()`, `@Roles()`,
`requireGuards` and the route table only know guards, so a token check that is middleware
alone leaves them blind.

```ts
import type { Context, Next } from 'hono'
import { jwt } from 'hono/jwt'

// `jwt()` stores the verified payload as the Hono variable `jwtPayload`.
const Token = createContextKey<{ sub: string }>('jwtPayload')

@Injectable()
class ReadToken implements Middleware {
  private verify = jwt({ secret: inject(Env).JWT_SECRET, alg: 'HS256' })

  use(c: Context, next: Next) {
    // No token: go on, and the guard refuses unless the route is public.
    // A wrong or expired token is refused here, by jwt().
    return c.req.header('authorization') ? this.verify(c, next) : next()
  }
}

class SignedIn implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!Token.find(context.c)) throw new UnauthorizedException('Sign in first')
    return true
  }
}

const app = await createApp({
  controllers,
  middleware: [ReadToken],
  guards: [SignedIn], // every route that is not @Public()
  requireGuards: true,
})
```

No Passport, no `JwtModule` and no strategy classes are involved. The [auth-jwt example](../examples/auth-jwt/app.ts)
is sign-in with tokens as a running app, on `hinojs/auth/jwt`.

## Example

The [middleware example](../examples/middleware/app.ts) has Hono's middleware for CORS, security headers,
request ids and ETags, and a middleware class that uses a service, with a test.

All the examples are described in [Examples](examples.md).

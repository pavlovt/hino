# Controllers and routes

A controller is a class with `@Controller()`. Each method with a route decorator becomes
one route on Hono.

```ts
import { Controller, Delete, Get, type Input, Post } from 'hinojs'
import type { Context } from 'hono'

@Controller('articles')
class ArticleController {
  @Get()
  list() {
    return [{ id: 1 }]
  }

  @Get(':slug')
  get({ params }: { params: { slug: string } }) {
    return { slug: params.slug }
  }

  @Post()
  create(_input: Input, c: Context) {
    return c.json({ created: true }, 201)
  }

  @Delete(':slug')
  remove() {}
}

const app = await createApp({ controllers: [ArticleController], prefix: 'api' })
```

The path is the app `prefix`, the controller prefix and the route path joined:
`GET /api/articles/:slug`. Paths use Hono's syntax, so `:id{[0-9]+}` and `*` work.

Route decorators: `@Get`, `@Post`, `@Put`, `@Patch`, `@Delete`, `@Options`, `@All`. Hono
answers `HEAD` from the `GET` route. An `@All()` answers what no route before it does: declared before
another route of the same path it would hide that one and its guards, so the app does not start.

## The handler

A handler receives `(input, c)`:

- `input.params`, `input.query`, `input.headers` and `input.cookies` are what Hono parsed,
  read on first access. With a schema they hold the validated value instead.
- `input.body` is only read when the route declares a body schema. Without one, read the
  body from `c.req` yourself.
- `c` is the Hono `Context`.

Without schemas you may type the parts you use by hand, as `get` does above. With schemas,
use `Input<typeof schemas>`; see [Validation and contracts](validation.md).

## What a handler returns

| Returned value | Response |
|---|---|
| a `Response` (for example `c.json(...)`) | sent as it is, with the headers of `@Header()` that it does not have |
| an object or array | JSON |
| a string | `text/plain` |
| nothing | `204 No Content` |
| `reply(status, value)` | the value as above, with that status; see [More than one response](validation.md#more-than-one-response) |
| an async iterable, on a route with `@Sse()` | a stream of events; see [Streaming](streaming.md) |

The status is `201` for `@Post` and `200` otherwise. Change it with `@HttpCode`. A status
that has no body, such as `@HttpCode(204)`, sends none, whatever the handler returns:

```ts
@Post('imports')
@HttpCode(202)
start() {
  return { queued: true }
}
```

## Headers and redirects

`@Header()` adds a header to what the handler returns; `@Header('content-type', 'text/csv')` replaces the
type that Hino gives a text or an object. A `Response` that has the header already
keeps its own.

```ts
@Get('report')
@Header('cache-control', 'no-store')
report() {
  return { total: 3 }
}

@Get('old-path')
@Redirect('/new-path', 301)
moved() {}
```

## Middleware

`@Use()` attaches any Hono middleware to a controller or to one route. Order: app
middleware, controller, route, then guards and the handler.

```ts
import { etag } from 'hono/etag'
import { requestId } from 'hono/request-id'
import { timeout } from 'hono/timeout'

@Controller('public')
@Use(etag()) // every route of this controller
class PublicController {
  @Get('feed')
  @Use(timeout(5_000)) // this route only
  feed() {}
}

const app = await createApp({ controllers: [PublicController], middleware: [requestId()] })
```

[Middleware](middleware.md) says which Hono middleware covers which need, and why `cors()`
goes on the app and not on a controller.

### Middleware that uses a service

A Hono middleware is a function, so it cannot `inject()`. Where middleware needs a
service, write a class with `use(c, next)`. Hino creates it the way it creates a guard,
and it goes wherever a function goes: `@Use()` and `createApp({ middleware })`.

```ts
import type { Context, Next } from 'hono'
import { Injectable, inject, type Middleware, Use } from 'hinojs'

@Injectable()
class Audit implements Middleware {
  private log = inject(AuditLog)

  async use(c: Context, next: Next) {
    const started = performance.now()
    await next()
    this.log.write(c.req.method, c.req.path, c.res.status, performance.now() - started)
  }
}

@Controller('accounts')
@Use(Audit)
class AccountController {}
```

Call `next()` to go on, or return a `Response` to answer at once. A singleton class is
created at boot; a request-scoped one is created for each request it runs in. This is what
Nest's interceptors and middleware classes become. To decide whether a request may pass,
use a [guard](guards.md): `requireGuards` and the route table see guards, not middleware.

### Which route the middleware runs for

Middleware on a controller runs in front of each of its routes. `routeOf(c)` gives the row
of the route table it is running for, so it can read what `@SetMetadata()` put on the route,
its path or the handler's name:

```ts
async function audit(c: Context, next: Next) {
  await next()
  const route = routeOf(c)
  if (route?.metadata.get('audited')) console.log(route.method, route.path, c.res.status)
}

@Controller('accounts')
@Use(audit)
class AccountController {
  @Delete(':id')
  @SetMetadata('audited', true)
  remove() {}
}
```

It is `undefined` where no route of a controller is running: in the app's `middleware`,
which runs before a route is chosen, and in a plain Hono route.

## Plain Hono routes

`app.hono` is the Hono instance, and `createApp({ hono })` registers onto one you already
have. Plain routes and controllers live side by side:

```ts
app.hono.get('/ping', (c) => c.text('pong'))
```

Guards and `requireGuards` apply to controller routes only. `app.plainRoutes()` lists what is
on the Hono instance and is not Hino's, so a test can say what is allowed to be there:

```ts
expect(app.plainRoutes()).toEqual([{ method: 'GET', path: '/ping' }])
```

### A router behind guards

A whole Hono router, such as the handler of an auth library or routes that are not
controllers yet, goes in `mount`. Hino mounts it under the app's prefix, in front of the
controllers, and runs guards before it:

```ts
const legacy = new Hono().get('/export', (c) => c.text('rows'))
const signIn = new Hono().post('/login', (c) => c.json({}))

const app = await createApp({
  controllers,
  guards: [AuthGuard],
  mount: [
    { path: 'reports', router: legacy, guards: [AdminGuard] },
    { path: 'auth', router: signIn, public: true },
  ],
  requireGuards: true,
})
```

`router` may also be a function that returns the router. It runs once at boot, when the
singletons exist, and can `inject()`: for a router that is made from a provider.

```ts no-check
mount: [{ path: 'auth', public: true, router: () => makeSignIn(inject(Database)) }]
```

The app's `guards` run first, then the router's own; `public: true` runs none. With
`requireGuards` a router that has neither stops the boot, as a route does. `app.mounts()`
lists them with their guards and routes. A guard there gets an `ExecutionContext` whose
route has no controller method: `handlerName` is `'(mounted router)'`.

**The guards cover every path under the router's own**, and so also a controller's route that
is there, even a `@Public()` one: its request passes the guards of the router first, then its own.
Give the router a path that no controller shares when you do not want that.

Several routers may share a path, such as one that adds routes to another's. The one listed first
answers where both have a route. A router of which every route is in one before it, with no
`all()` or `mount()` that may answer something else, would never answer, so it stops the boot: two
`mcp()` or two `graphql()` plugins at one path, for example.

The path takes everything under it, so it is written without a `*`: `'auth'`, not `'auth/*'`. Three
things in it stop the boot, because the guards would not run for every path that the router takes:

- a `*`;
- a last parameter that may be left out, `'auth/:id?'`: for both, `/auth` itself would be open;
- a pattern with a `/` in it, `':file{a/b}'`.

A parameter that is always there, `':tenant'` or `':id{[0-9]+}'`, is fine.

The app's `bodyLimit` does not cover a mounted router, which may take larger bodies than Hino
knows of. Where it should have one, use Hono's:
`legacy.use(bodyLimit({ maxSize: 1024 * 1024 }))` from `hono/body-limit`.

## Routes from data

A controller is a class, and a class can be made in a function. That is how routes that are
only known at boot are written: one per entry of a list, or a controller that exists only
when a feature is configured. The decorators are applied where the class is made:

```ts
interface Endpoint {
  method: 'GET' | 'POST'
  path: string
  run: (c: Context) => unknown
}

const verbs = new Map([
  ['GET', Get],
  ['POST', Post],
])

function endpointController(endpoint: Endpoint) {
  const route = verbs.get(endpoint.method)!(endpoint.path)

  @Controller('custom')
  class EndpointController {
    @route
    @UseGuards(AuthGuard)
    handle(_: unknown, c: Context) {
      return endpoint.run(c)
    }
  }
  return EndpointController
}

const app = await createApp({
  controllers: [...controllers, ...endpoints.map(endpointController)],
})
```

Each call makes a class of its own, with its own routes, so the route table, the guards and
`requireGuards` see every one. Look the decorator up in a `Map`, not in a plain object, when
the method's name comes from a file or a request. Values the class needs can also come from
a provider: `inject()` works in it as in any controller.

## Inheritance

Routes are inherited, with their guards and middleware. A subclass can add routes or replace a handler;
the route decorator stays on the base method. What a subclass adds to the guards, and what
`@Public()` does there, is under [Where guards apply](guards.md#where-guards-apply).

```ts
abstract class CrudController {
  @Get()
  list(): unknown {
    return []
  }
}

@Controller('cats')
class CatController extends CrudController {
  override list() {
    return ['Tom']
  }
}
```

## API versions

Turn versions on with `versioning`, and say which version a controller or a route is:

```ts
import { Controller, createApp, Get, Version } from 'hinojs'

@Controller({ path: 'users', version: '1' })
class UsersV1Controller {
  @Get()
  list() {
    return [{ name: 'Ada Lovelace' }]
  }
}

@Controller({ path: 'users', version: '2' })
class UsersV2Controller {
  @Get()
  list() {
    return [{ firstName: 'Ada', lastName: 'Lovelace' }]
  }

  @Get('export')
  @Version(['2', '3']) // replaces the controller's version for this route
  export() {}
}

const app = await createApp({
  controllers: [UsersV1Controller, UsersV2Controller],
  versioning: { type: 'path' }, // GET /v1/users and GET /v2/users
})
```

| `versioning` | The request names the version | Options |
|---|---|---|
| `{ type: 'path' }` | in the path, after the app's `prefix`: `/api/v2/users` | `prefix`, default `'v'` |
| `{ type: 'header', header: 'x-api-version' }` | in that header: `x-api-version: 2` | |
| `{ type: 'media-type' }` | in the `Accept` header: `application/json;v=2` | `key`, default `'v='` |

What you need to know:

- A version is a string that is compared exactly: `'2'` is not `'2.0'`. In the `Accept` header the
  `key` is read in any case, and a value may be in quotes: `V="2"` asks for version `2`.
- A route without a version is not versioned. With `path` it has no version in its path.
  With the other two kinds it answers every request for its path that no versioned route
  takes, so it also serves as the fallback for a request that names no version.
- `versioning: { type: 'path', defaultVersion: '1' }` gives every route without a version
  that one.
- With `header` and `media-type`, a request that names no version, or one that no route
  has, gets a `404` unless a route without a version is there.
- A version on a controller or a route without `versioning` in `createApp` stops the boot.
- Path versions cost nothing per request: they are part of the route's path. With the
  other two kinds, the routes of a path are tried in the order of declaration, and each
  reads the header once for the route and once for each `@Use()` middleware it has.

The version is in the route table (`route.version`), in the
[OpenAPI document](openapi.md#api-versions) and in the manifest of the
[typed client](client.md#the-manifest), which then sends the right header by itself.

## The route table

`app.routes()` returns every controller route: method, path, controller, handler name,
schemas, guards, whether it is public, its version, its body limit and metadata. A route
with several versions has one row for each. Two handlers for the same method, path and
version stop the boot.

## Example

The [controllers example](../examples/controllers/app.ts) is this guide as an app that starts, with a test. The
[versioning example](../examples/versioning/app.ts) has two versions of a controller side by side.

All the examples are described in [Examples](examples.md).

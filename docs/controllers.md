# Controllers and routes

A controller is a class with `@Controller()`. Each method with a route decorator becomes
one route on Hono.

```ts
import { Controller, Delete, Get, type Input, Post } from 'hino'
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
answers `HEAD` from the `GET` route.

## The handler

A handler receives `(input, c)`:

- `input.params`, `input.query` and `input.headers` are what Hono parsed, read on first
  access. With a schema they hold the validated value instead.
- `input.body` is only read when the route declares a body schema. Without one, read the
  body from `c.req` yourself.
- `c` is the Hono `Context`.

Without schemas you may type the parts you use by hand, as `get` does above. With schemas,
use `Input<typeof schemas>`; see [Validation and contracts](validation.md).

## What a handler returns

| Returned value | Response |
|---|---|
| a `Response` (for example `c.json(...)`) | sent as it is |
| an object or array | JSON |
| a string | `text/plain` |
| nothing | `204 No Content` |
| an async iterable, on a route with `@Sse()` | a stream of events; see [Streaming](streaming.md) |

The status is `201` for `@Post` and `200` otherwise. Change it with `@HttpCode`:

```ts
@Post('imports')
@HttpCode(202)
start() {
  return { queued: true }
}
```

## Headers and redirects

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
import { Injectable, inject, type Middleware, Use } from 'hino'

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

## Plain Hono routes

`app.hono` is the Hono instance, and `createApp({ hono })` registers onto one you already
have. Plain routes and controllers live side by side:

```ts
app.hono.get('/ping', (c) => c.text('pong'))
```

Guards and `requireGuards` apply to controller routes only.

## Inheritance

Routes are inherited. A subclass can add routes or replace a handler; the route decorator
stays on the base method.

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

## The route table

`app.routes()` returns every controller route: method, path, controller, handler name,
schemas, guards, whether it is public, and metadata. Two handlers for the same method and
path stop the boot.

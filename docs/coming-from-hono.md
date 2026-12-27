# Coming from Hono

This is the shortest move, because a Hino app is a Hono app. Your routes, your middleware and your
deployment stay, and you add controllers where you want them. There is no second app, and you can stop
halfway for as long as you like.

It pays off when the app has outgrown handlers in a few files: services are passed around by hand, each
route repeats its checks, or nobody can say which routes are open. For a small API, or a worker that has to
be tiny, plain Hono is the better choice.

## Start with the app you have

Hino needs Hono 5. Move to it first, as a change of its own.

Then give your instance to `createApp()`. Nothing else changes, and the old routes answer as before:

```ts
import { Hono } from 'hono'

const hono = new Hono()
hono.get('/health', (c) => c.text('ok')) // your routes and middleware

const app = await createApp({ hono, controllers: [UserController] })
export default app.hono
```

**One thing does change: errors.** Hino replaces the `onError` and `notFound` of the instance, so that all
errors look the same. An error of an old route that your `onError` turned into JSON is now a problem document.
Move what your `onError` does to [`mapError`](errors.md#errors-of-your-own), and the shape of the body to
[`renderProblem`](errors.md#another-shape-than-a-problem-document). A sub-app that you add with `route()` and
that has an `onError` of its own keeps it.

**Middleware counts from where it stands.** `hono.use()` on the instance, before `createApp()`, runs for the
controllers as well.

## Put the old routes behind guards

Routes on the instance are not seen by Hino's guards, nor by `requireGuards`. A router in `mount` is, so this
is the better place for routes that stay as they are for a while:

```ts
const app = await createApp({
  controllers: [UserController],
  guards: [SignedIn],
  mount: [
    { path: 'reports', router: reports }, // behind SignedIn
    { path: 'webhooks', router: hooks, public: true },
  ],
  requireGuards: true,
})
```

`app.plainRoutes()` lists what is still outside. Test that the list only gets shorter. A mounted router has no
body limit unless you give it one: see [A router behind guards](controllers.md#a-router-behind-guards).

## A route, before and after

```ts no-check
// Hono
const users = new Hono<{ Variables: { user: User } }>()
  .use(requireUser)
  .post('/', zValidator('json', CreateUser), async (c) => {
    const user = await createUser(c.env.db, c.req.valid('json'))
    return c.json(user, 201)
  })
```

```ts
// Hino
const createUser = { body: CreateUser }

@Controller('users')
@UseGuards(SignedIn)
class UserController {
  private users = inject(UserService)

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return this.users.create(body)
  }
}
```

A handler still gets the context as its second argument, and may return `c.json()`, `c.html()` or any
`Response`. So the inside of a handler can often move as it is.

## What becomes what

| Hono | Hino |
|---|---|
| `new Hono().basePath('/api')` | `createApp({ prefix: 'api' })` |
| `app.route('/users', users)` | `@Controller('users')`, or `mount` for a router that stays |
| `zValidator('json', schema)`, `sValidator()` | `{ body: schema }` on the route |
| `c.req.valid('json')` | `input.body` |
| the targets `param`, `query`, `header`, `cookie`, `form` | `params`, `query`, `headers`, `cookies`, and `body` for JSON and forms |
| `c.set('user', user)`, `Variables` | [`createContextKey<User>('user')`](guards.md), which needs no type on the app |
| `createMiddleware()`, `app.use()` | the same function, in `@Use()` or `createApp({ middleware })` |
| a middleware that needs a service | [a class with `use(c, next)`](middleware.md#middleware-that-uses-a-service) |
| a middleware that decides who may pass | a [guard](guards.md) |
| `HTTPException` | works; Hino's exceptions can carry more fields |
| `hc<AppType>()` | [`createClient<Api>()`](client.md) |
| `streamSSE()` | [`@Sse()`](streaming.md); `streamSSE()` still works |
| `upgradeWebSocket()` | [`@Socket()`](websockets.md) |
| `@hono/zod-openapi` | [`hinojs/openapi`](openapi.md), from the schemas of the routes |
| `app.request()`, `testClient()` | `app.request()`, and the [typed client](client.md#in-tests) in tests |
| `serve({ fetch: app.fetch })` | `listen(app)`, which also shuts down cleanly |

## Keep in mind

- **`POST` answers `201`** when a handler returns a plain value. With `return c.json(value)` it is `200`, as in
  Hono. So a handler that you change from one to the other changes its status.
- **The body of a `400` differs.** `zValidator` sends zod's own result, and Hino a problem document with a list
  of `errors`. Clients that show messages next to a field need the new shape, or `renderProblem`.
- **There is a body limit.** Hono has none by default. Hino reads at most 1 MiB for a controller route: see
  [Body size](validation.md#body-size).
- **`hc` does not see controllers.** The type of the Hono instance knows only the routes that were chained on it.
  Keep `hc` for those, and use `createClient()` for controllers. Both can be in one front end.
- **Starting is asynchronous.** `createApp()` returns a promise, since services may have to connect. Where a
  platform wants the app at once, use a top-level `await`.
- **On Cloudflare Workers** bindings come with a request, not at the start. `createWorker()` takes care of that:
  see [Cloudflare Workers](cloudflare.md).
- **Decorators have to be compiled.** A Hono app often runs without a build. Look at
  [Build tools](build-tools.md) for yours.

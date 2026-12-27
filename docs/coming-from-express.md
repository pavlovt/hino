# Coming from Express

Express gives you routing and middleware, and leaves the rest to you. Hino has an answer for most of
that rest, so a move is less about new syntax and more about which of your own code you can delete. Read
[Plan a migration](migrating.md) for running both apps side by side. This page is what is special to
Express.

## The main differences

- **There is no `req` and `res`.** A handler gets checked input and returns a value. The Hono context `c`
  is there for the rest.
- **Express middleware does not run in Hino.** Hono has its own for the usual needs: see
  [the table](#middleware).
- **Order matters less.** A route belongs to a controller. It does not depend on what was registered above
  it with `app.use()`.
- **TypeScript is expected.** Hino uses decorators, so plain JavaScript needs a compile step.

## A route, before and after

```ts no-check
// Express
router.post('/users', requireUser, async (req, res, next) => {
  try {
    const parsed = CreateUser.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ issues: parsed.error.issues })
    const user = await createUser(req.app.locals.db, parsed.data)
    res.status(201).json(user)
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'email_taken' })
    next(error)
  }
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

The check of the body, its `400` and the `201` come from the route. The database is in the service, and what
its errors mean is said once, in [`mapError`](errors.md#errors-of-your-own).

## What becomes what

| Express | Hino |
|---|---|
| `express.Router()`, `app.use('/users', router)` | `@Controller('users')` |
| `req.params`, `req.query`, `req.body`, `req.cookies` | `input.params`, `input.query`, `input.body`, `input.cookies`, with a [schema](validation.md) on the route |
| `req.get('x-name')` | `input.headers`, or `c.req.header('x-name')` |
| `res.json(value)` | `return value` |
| `res.status(202).json(value)` | `return reply(202, value)`, or `@HttpCode(202)` |
| `res.sendStatus(204)` | return nothing |
| `res.set(name, value)` | `@Header(name, value)`, or `c.header(name, value)` |
| `res.redirect(url)` | `@Redirect(url)`, or `return c.redirect(url)` |
| `res.cookie()` | `setCookie(c, name, value)` from `hono/cookie` |
| `res.render(view, data)` | `@Render()`: see [Views](views.md) |
| `res.write()` and `res.end()` | `@Sse()`, or a `Response` with a stream: see [Streaming](streaming.md) |
| `res.locals.user`, `req.user` | [`createContextKey()`](guards.md), or the caller from [`hinojs/auth`](auth.md) |
| `app.locals.db`, a module with a global | a provider and `inject()`: see [Dependency injection](dependency-injection.md) |
| `next(error)`, the error middleware with four arguments | throw; `mapError` and `renderProblem`: see [Errors](errors.md) |
| `express.static()` | `serveStatic()` from `@hono/node-server/serve-static` on [`app.hono`](controllers.md#plain-hono-routes) |
| `app.set('trust proxy', 1)`, `req.ip` | `createApp({ trustProxy: 1 })`, `clientAddress(c)` |
| `app.listen(3000)` | `listen(app, { port: 3000 })`, which also shuts down cleanly |
| `supertest(app)` | `app.request('/users')`, without a server: see [Testing](testing.md) |

## Middleware

| Express | Hino |
|---|---|
| `express.json()`, `express.urlencoded()` | nothing: a route with a `body` schema reads both |
| `cors`, `helmet`, `compression` | `cors()`, `secureHeaders()`, `compress()` of Hono |
| `morgan` | `createApp({ accessLog: true })` |
| `express-rate-limit` | [`rateLimit()`](rate-limiting.md) |
| `multer` | `z.file()` in the schema, or `uploadParts()`: see [Uploads](uploads.md) |
| `express-validator`, `celebrate` | the route's schemas |
| `cookie-parser` | nothing: `input.cookies` |
| `express-session` | an authenticator that reads the session: see [below](#sessions-of-express-session) |
| `passport` | [`hinojs/auth`](auth.md), or [better-auth](better-auth.md) for sign-in with Google and others |
| your own that decides who may pass | a [guard](guards.md) |
| your own that does something around a request | a Hono middleware: `async (c, next) => { await next() }` |

Turn a middleware that checks access into a guard, and do not leave it a middleware. Only guards are seen by
`requireGuards`, by `@Public()` and by the route table.

## Keep in mind

- **The body limit is higher.** Express takes 100 kB of JSON, Hino 1 MiB. `createApp({ bodyLimit: 100 * 1024 })`
  keeps the old one.
- **A form is read too.** A route with a `body` schema reads JSON and forms. Where the browser signs in with a
  cookie, add `csrf()` from `hono/csrf`.
- **A field that is not in the schema is dropped.** `req.body` had everything the client sent. With zod, use
  `z.looseObject()` where the rest is needed.
- **Values of the query are text.** `z.coerce.number()` makes a number. For a key that comes several times,
  put a list in the schema: without a schema, `input.query` has only the first value.
- **A slash at the end and capital letters** matched in Express and do not in Hino.
- **No `ETag`.** Express adds one to every answer. A client that polls with `If-None-Match` gets full answers
  until you add `etag()`.
- **An error page is no longer HTML.** It is `application/problem+json`, and the message of an unknown error
  is only in the log.
- **Work that started without `await`** and outlives the answer still runs, but the shutdown does not wait for
  it. Give it to a [queue](queues.md).

## Sessions of `express-session`

While both apps run, Hino can read the sessions that Express makes. The cookie holds the session's id with a
signature, and the store holds the rest. This is for the Redis store with its default prefix:

```ts no-check
import { unsign } from 'cookie-signature'
import { getCookie } from 'hono/cookie'

const expressSessions = (redis: Redis, secret: string) => ({
  async authenticate(c: Context) {
    const cookie = getCookie(c, 'connect.sid')
    const id = cookie?.startsWith('s:') && unsign(cookie.slice(2), secret)
    if (!id) return null
    const stored = await redis.get(`sess:${id}`)
    return stored ? (JSON.parse(stored).user ?? null) : null
  },
})

const app = await createApp({
  controllers,
  plugins: [auth({ authenticator: () => expressSessions(inject(RedisClient), inject(Env).SESSION_SECRET) })],
  guards: [SignedIn],
})
```

`user` is the name under which your app keeps the user in the session. Leave signing in and out in Express
until the last route has moved. An authenticator only reads, so a session that is used by moved routes alone
is not extended.

## Both apps on one server

An Express app is a `(request, response)` function, so it is the `oldApp` of
[Plan a migration](migrating.md#both-apps-on-one-server) as it is:

```ts no-check
// old/app.ts
export const oldApp = express()
```

If the Express app has to stay in front, pass the moved paths on before anything reads the body:

```ts no-check
const hino = getRequestListener(app.fetch)

oldApp.use((req, res, next) => {
  if (isMoved(req.originalUrl)) hino(req, res)
  else next()
})
oldApp.use(express.json()) // after it
```

Do not write `oldApp.use('/users', hino)`: Express takes `/users` off the URL, and Hino does not find the
route.

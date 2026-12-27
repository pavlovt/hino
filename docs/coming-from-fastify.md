# Coming from Fastify

Fastify and Hino agree on much: a route has schemas, a handler returns its value, and an app is tested
without a server. What differs is how an app is put together, and what a schema does to the data. Read
[Plan a migration](migrating.md) for running both apps side by side. This page is what is special to
Fastify.

## A route, before and after

```ts no-check
// Fastify
export default async function users(fastify: FastifyInstance) {
  fastify.addHook('preHandler', fastify.authenticate)

  fastify.post('/users', {
    schema: { body: CreateUserSchema, response: { 201: UserSchema } },
    handler: async (request, reply) => {
      reply.code(201)
      return fastify.users.create(request.body)
    },
  })
}
```

```ts
// Hino
const createUser = { body: CreateUser, response: User }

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

## What becomes what

| Fastify | Hino |
|---|---|
| `fastify.register(plugin, { prefix })` for routes | `@Controller(prefix)` |
| `fastify.decorate('users', service)` | an `@Injectable()` class and `inject()`: see [Dependency injection](dependency-injection.md) |
| `fastify-plugin`, `dependencies` | not needed: a service is made when something injects it |
| `request.params`, `query`, `body`, `headers` | the same names on `input` |
| `reply.code(202).send(value)` | `return reply(202, value)` |
| `schema.response` for each status | [`response`](validation.md#the-response-schema) or [`responses`](validation.md#more-than-one-response) |
| `setErrorHandler()`, `schemaErrorFormatter` | [`mapError` and `renderProblem`](errors.md) |
| `onRequest`, `preHandler` that decides who may pass | a [guard](guards.md) |
| `onRequest`, `onResponse` that does something | [middleware](middleware.md): before and after `await next()` |
| `onSend` that changes the answer | middleware that sets `c.res` |
| `onReady`, `onClose` | `onApplicationBootstrap()`, `onApplicationShutdown()`: see [Lifecycle](lifecycle.md) |
| `@fastify/jwt`, `@fastify/auth` | [`hinojs/auth`](auth.md) |
| `@fastify/cors`, `@fastify/helmet`, `@fastify/compress` | `cors()`, `secureHeaders()`, `compress()` of Hono |
| `@fastify/rate-limit` | [`rateLimit()`](rate-limiting.md) |
| `@fastify/multipart` | `z.file()` in the schema, or `uploadParts()`: see [Uploads](uploads.md) |
| `@fastify/websocket` | [`@Socket()`](websockets.md) |
| `@fastify/swagger` | [`hinojs/openapi`](openapi.md) |
| `@fastify/env` | [`createConfig()`](configuration.md) |
| `fastify.inject()` | `app.request()`: see [Testing](testing.md) |
| `trustProxy`, `request.ip` | `createApp({ trustProxy })`, `clientAddress(c)` |

## JSON Schema to zod

Hino takes any [Standard Schema](https://standardschema.dev) library, and a plain JSON Schema object is not
one. Most schemas have to be written again, in zod or another library. If yours are written with TypeBox or
with zod already, look whether your version of it implements Standard Schema, and keep them.

The rules of Fastify's validator are looser than those of a zod schema. This is where a move breaks clients
that worked before:

| Fastify's default | The same in zod |
|---|---|
| **changes types**: `"5"` in a JSON body is accepted for an integer | `z.coerce.number().int()`. A plain `z.number()` answers `400` |
| fills in `default` | `.default(value)` |
| `additionalProperties: false` removes the field | `z.object()` does so without asking |
| without it, more fields come through | `z.looseObject()` |
| stops at the first error | Hino lists all of them |

`z.coerce` is wider than Fastify: it makes `0` of `null` and of an empty string. For a body, ask first
whether any client sends numbers as text. For `params` and `query`, where every value is text, it is right.

## Keep in mind

- **Encapsulation is gone.** A hook in a Fastify plugin holds for the routes in that plugin. In Hino, what is
  on the app holds for all routes, and what is on a controller for its routes. Look at each hook, and say
  which of the two it was.
- **`POST` answers `201`**, and Fastify `200`. Use `@HttpCode(200)` where a client compares the status.
- **`null` is `204`.** Fastify sends the text `null` with a `200`. A client that calls `response.json()` on
  a `204` fails.
- **`return reply`** means nothing here. What the handler returns is the answer. There is no `reply.hijack()`:
  return a `Response`.
- **The response schema checks.** Fastify's serializer leaves out what the schema does not have. Hino does too,
  and a value that breaks the schema is an error: see [The response schema](validation.md#the-response-schema).
- **The log has another shape.** To keep pino and its fields, give it to `createApp({ logger })` as in
  [Lifecycle](lifecycle.md), and use `accessLog` for the line of each request.
- **The error shape differs.** [`renderProblem`](migrating.md#keep-the-shape-of-your-errors) keeps
  `statusCode`, `error` and `message`. The field `code`, such as `FST_ERR_VALIDATION`, has no counterpart.

## Both apps on one server

After `ready()`, `fastify.routing` is the `(request, response)` function that
[Plan a migration](migrating.md#both-apps-on-one-server) calls `oldApp`:

```ts no-check
// old/app.ts
const fastify = buildFastify()
await fastify.ready()

export const oldApp = fastify.routing
export const closeOldApp = () => fastify.close()
```

If the Fastify app has to stay in front, take the moved paths out in `onRequest`, before the body is read:

```ts no-check
const hino = getRequestListener(app.fetch)

fastify.addHook('onRequest', async (request, reply) => {
  if (!isMoved(request.raw.url)) return
  reply.hijack() // Fastify does not answer this one
  await hino(request.raw, reply.raw)
})
```

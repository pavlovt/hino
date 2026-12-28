# Validation and contracts

A route's schemas are its contract. They validate the request, give the handler its types
and filter the response. Any [Standard Schema](https://standardschema.dev) library works;
the examples use zod.

```ts
import { Controller, type Input, Post } from 'hinojs'
import { z } from 'zod'

const createNote = {
  params: z.object({ id: z.coerce.number().int() }),
  query: z.object({ notify: z.stringbool().default(false) }),
  body: z.object({ text: z.string().min(1) }),
  response: z.object({ id: z.number(), text: z.string() }),
}

@Controller('users')
class NoteController {
  @Post(':id/notes', createNote)
  create({ params, query, body }: Input<typeof createNote>) {
    // params.id is a number, query.notify a boolean, body.text a string
    return { id: 1, text: body.text, internalFlag: true }
  }
}
```

Everything in a path and a query is text. For a number write `z.coerce.number()`, and
`z.string().regex(/^\d+$/).transform(Number)` where an empty value must not be a 0. For a boolean
write `z.stringbool()`: `z.coerce.boolean()` takes the text `false` for `true`.

| Key | Validated value |
|---|---|
| `params` | path parameters |
| `query` | query string; a repeated key becomes an array |
| `headers` | request headers, names in lower case |
| `cookies` | the request's cookies, as an object of names and decoded values |
| `body` | JSON, or form fields for `multipart/form-data` and `application/x-www-form-urlencoded`. A file is a `File`, for `z.file()`: see [Uploads](uploads.md) |
| `response` | the value the handler returns |
| `responses` | the value for each status, for a route with [more than one](#more-than-one-response) |

## The compiler checks the handler

The route decorator knows the schemas, so a handler that expects something else does not
compile:

```ts
const createNote = { body: z.object({ text: z.string() }) }

@Controller('notes')
class NoteController {
  // @ts-expect-error: the body is { text: string }, as the schema says
  @Post(':id/notes', createNote)
  create(input: { body: { text: number } }) {}

  // @ts-expect-error: there is no body without a body schema
  @Get('plain')
  plain(input: { body: { text: string } }) {}
}
```

The `@ts-expect-error` lines are there because this page's code is compiled: without them
the two routes are compile errors.

Parts without a schema can be typed by hand.

## Invalid requests

Every part is checked before the handler runs, and all problems are reported together as
one `400`:

```json
{
  "type": "about:blank",
  "title": "Bad Request",
  "status": 400,
  "detail": "Request validation failed",
  "errors": [
    { "in": "params", "path": "id", "message": "Invalid input: expected number, received NaN" },
    { "in": "body", "path": "text", "message": "Too small: expected string to have >=1 characters" }
  ]
}
```

A body that is not valid JSON is also a `400`.

## Checking a value yourself

A value that no route checks, such as an argument of a [GraphQL field](graphql.md#checking-an-argument), a line of a
file or the answer of another service, goes through `checkValue()`:

```ts
import { checkValue, Injectable } from 'hinojs'
import { z } from 'zod'

const Address = z.object({ street: z.string().min(1), postcode: z.string().min(4) })

@Injectable()
class Addresses {
  save(input: unknown) {
    const address = checkValue(Address, input, { status: 422, path: 'input.address' })
    return address.postcode // address has the type that the schema gives
  }
}
```

It returns what the schema makes of the value, with defaults and conversions. When the value does not fit, it throws the
`ValidationException` of a route, with every issue, and the client gets the answer [above](#invalid-requests).

| Option | Default | What it does |
|---|---|---|
| `status` | `400` | the status of the answer |
| `path` | none | stands in front of the path of each issue: `postcode` becomes `input.address.postcode` |
| `in` | `'body'` | `in` of each issue |

- **A schema that has to wait**, for example one with an `async` refinement, needs `await checkValueAsync(...)`, which takes
  the same arguments. `checkValue()` cannot wait. It throws an ordinary `Error` for such a schema, which is a `500`.
- **The messages are those of the schema.** The translations of [`hinojs/i18n`](i18n.md) are for the schemas of routes.
- **Not every wrong value is the client's mistake.** For the answer of another service, catch the exception, or the client
  gets a `400` for what it did not send.

## The body's content type

A route with a `body` schema reads JSON (`application/json` and the types built on it, such
as `application/merge-patch+json`) and forms. A request that names another content type,
for example `text/plain` or `application/xml`, gets a `415 Unsupported Media Type`, and so does
a body without a `Content-Type` header. A page of another site can send such a body with the
user's cookies, and the browser does not ask your application first. A request without a body
needs no header.

To take another format, leave the `body` schema out and read the request yourself, with
`c.req.text()` or `c.req.arrayBuffer()`.

In a form every value is text, and a field that was sent once is one text, also where the
schema wants a list. Name the field `tags[]`, which is always a list, or accept both with
`z.array(z.string()).or(z.string())`.

## Body size

`bodyLimit` is the largest request body in bytes. The default is 1 MiB. A larger body gets a
`413 Payload Too Large`:

```ts
const app = await createApp({ controllers, bodyLimit: 100 * 1024 })
```

Middleware that unpacks a body and puts it into `c.req.raw` is covered, in the app's `middleware`, on the instance given as `createApp({ hono })`, in
`@Use()` and in the `before` step of a plugin: the limit is for what comes out, as it is read. Middleware that unpacks a body **into memory**
has done so before any limit can stop it: give that middleware one of its own.

**A body that a guard puts in place of the request's is not counted**, nor one of the `afterGuards` step of
a plugin: both run after the limit. Unpack a body in `@Use()` middleware, not there.

The app's limit applies to `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS` and `@All` routes, and to
every other route that has a `body` schema.
`@BodyLimit()` sets another one for a controller or a route, and wins over the app's. `false`,
in either place, is no limit:

```ts
import { BodyLimit, Controller, Post } from 'hinojs'

@Controller('files')
class FileController {
  @Post()
  @BodyLimit(20 * 1024 * 1024)
  upload() {}
}
```

A request with a `Content-Length` header is refused by that number alone, before the route's
own middleware and its guards. A [rate limit](rate-limiting.md) by address comes first. A body without one (`Transfer-Encoding: chunked`) is counted
while it is read, and reading stops at the limit: nothing over it is ever held in memory. Such
a body is not touched for a request that a guard refuses, or by a handler that does not ask
for it.

The limit covers the routes of controllers, those of plugins too, with their `@Use()`
middleware. It does not cover the rest:

| What | Its limit |
|---|---|
| the app's `middleware`, when it reads the body | none: it runs before a route is chosen. Read the body in `@Use()` middleware |
| a router in [`mount`](controllers.md#a-router-behind-guards) | none: it is plain Hono, and Hino does not know what it takes. Give the router Hono's `bodyLimit()` |
| a plain Hono route, added to `app.hono` | none, as for a mounted router |
| [better-auth](better-auth.md) | its plugin's `bodyLimit`, 1 MiB |
| [brace-auth](brace-auth.md) | its plugin's `bodyLimit`, 100 KiB |
| the [MCP](mcp.md) endpoint | its plugin's `bodyLimit`, 1 MiB. A tool call is also a request to the route, whose own limit counts the arguments |

## Cookies

A `cookies` schema validates the cookies of the request. Without one, `input.cookies` holds
them all, as strings:

```ts
const withSession = { cookies: z.object({ session: z.string().min(16) }) }

@Controller('me')
class MeController {
  @Get('', withSession)
  me({ cookies }: Input<typeof withSession>) {
    return { session: cookies.session }
  }
}
```

To set a cookie, use Hono's helper with the context, the handler's second argument:
`setCookie(c, 'session', value, { httpOnly: true, secure: true, sameSite: 'Lax' })` from
`hono/cookie`. A signed cookie is read with `getSignedCookie` from the same module.

## The response schema

The returned value is passed through `response` before it is sent. With zod's `z.object` and
valibot's `v.object`, fields that are not declared are removed, so `internalFlag` above never
leaves the server. This is the cheap way to make sure a password hash cannot leak.

The schema library decides this, not Hino. ArkType keeps undeclared fields unless the type says
`'+': 'delete'`, and a loose or passthrough object keeps them too. The same holds for a `body`
schema and what the handler gets.

If the value does not match the schema, the client gets a `500` without details and the
mismatch is logged with the route's name. Empty results are not checked: a handler that returns
`null` or nothing answers `204`, whatever the schema says. For something that does not exist, throw
`new NotFoundException()`.

Turn it off for the whole app when you measure it to matter:

```ts
const app = await createApp({ controllers, validateResponses: false })
```

## More than one response

A route that answers with one status and one shape uses `response`. A route with several,
such as "created now" or "accepted for later", declares each under `responses`, and the
handler says which one it is with `reply()`:

```ts
import { Controller, type Input, Post, reply } from 'hinojs'

const createReport = {
  body: z.object({ rows: z.number() }),
  responses: {
    201: z.object({ id: z.number(), url: z.string() }),
    202: z.object({ jobId: z.string() }),
    204: null, // a status without a body
  },
}

@Controller('reports')
class ReportController {
  @Post('', createReport)
  create({ body }: Input<typeof createReport>) {
    if (body.rows === 0) return reply(204)
    if (body.rows > 10_000) return reply(202, { jobId: 'job-1' })
    return reply(201, { id: 1, url: '/reports/1' })
  }
}
```

The compiler checks each `reply()` against the schema of its status: `reply(202, { id: 1 })`,
`reply(200, …)` and a plain `return { id: 1 }` do not compile here. When the response is
sent, the value passes through that status's schema, as with `response`.

A route cannot have both `response` and `responses`; the app does not start. Errors stay
exceptions: `throw new NotFoundException()` needs no entry in `responses`. Document them
with [`@ApiResponse`](openapi.md#decorators).

`reply()` also works on a route with `response`, or with no schema, to choose the status
at run time: `return reply(202, value)`. For a status that is always the same, use
`@HttpCode()`.

## Cost

A route without schemas does no validation work at all. With schemas, the cost is the
schema library's own; see [Performance](performance.md).

## Example

The [validation example](../examples/validation/app.ts) has a route for each part of this guide: a body, path
parameters, a query string, cookies, a filtered response, several statuses and a body limit.

All the examples are described in [Examples](examples.md).

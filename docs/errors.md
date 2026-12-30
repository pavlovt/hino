# Errors

Throw an exception anywhere: in a handler, a service or a guard. Hino answers with
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) `application/problem+json`.

This page is about API routes. An error on a page, a route with `@Render()`, is shown as
a page: see [Views](views.md#error-pages).

```ts
import { ConflictException, NotFoundException } from 'hinojs'

throw new NotFoundException(`No user with id ${id}`)
```

```json
{ "type": "about:blank", "title": "Not Found", "status": 404, "detail": "No user with id 7" }
```

## Extra fields and headers

Pass an object to add fields to the problem document, and options for headers or a problem
type:

```ts
throw new ConflictException(
  { detail: 'That email is already registered', field: 'email' },
  { type: 'https://example.com/problems/duplicate-email', headers: { 'retry-after': '5' } },
)
```

## The classes

`BadRequestException` 400, `UnauthorizedException` 401, `ForbiddenException` 403,
`NotFoundException` 404, `MethodNotAllowedException` 405, `NotAcceptableException` 406,
`RequestTimeoutException` 408, `ConflictException` 409, `GoneException` 410,
`PayloadTooLargeException` 413, `UnsupportedMediaTypeException` 415,
`UnprocessableEntityException` 422, `TooManyRequestsException` 429,
`InternalServerErrorException` 500, `NotImplementedException` 501,
`BadGatewayException` 502, `ServiceUnavailableException` 503, `GatewayTimeoutException` 504.

For any other status, use the base class: `new HttpException('Payment required', 402)`.
Your own exceptions can extend any of them.

## Errors of your own

A service should not know about HTTP. Let it throw its own errors, and say once what each
of them means:

```ts
import { ConflictException, createApp, NotFoundException } from 'hinojs'

class UserNotFound extends Error {}
class EmailTaken extends Error {}

const app = await createApp({
  controllers: [UserController],
  mapError(error, c) {
    if (error instanceof UserNotFound) return new NotFoundException(error.message)
    if (error instanceof EmailTaken) return new ConflictException({ detail: error.message, field: 'email' })
  },
})
```

`mapError` receives every error that is not already an `HttpException` or Hono's
`HTTPException`, with the Hono context. Return an `HttpException` and it is rendered like
one that was thrown. Return a `Response` to send exactly that. Return nothing and the
error stays a `500`. Hino has no exception-filter classes: this one function is the place.

If `mapError` itself throws, that is logged and the error stays a `500`.

`mapError` also takes an array, for an application whose parts each know their own
errors. Each function is asked in turn, and the first that returns something wins:

```ts
const app = await createApp({ controllers, mapError: [billingErrors, databaseErrors] })
```

The errors of Hino's own functions have mappers too: `databaseErrors()` for
[the database](repositories.md), also without Drizzle from [`hinojs/postgres`](orms.md#errors-with-kysely), and
`resilienceErrors()` for
[a timeout and an open circuit](resilience.md#in-a-request).

A [plugin](plugins.md) can bring a mapper for its own errors. Those are asked after the
application's.

## Another shape than a problem document

An API that already answers errors in its own shape, say `{ "error": "not_found" }`, keeps
it with `renderProblem`. It is called for every error Hino would answer as a problem
document: a thrown exception, a request that fails its schemas, a guard that refuses, a
body over the limit, and a path with no route, also in an app with [pages](views.md) where no view
shows the error.

```ts
import { createApp, ValidationException } from 'hinojs'

const codes = new Map([
  [400, 'invalid'],
  [401, 'unauthorized'],
  [403, 'forbidden'],
  [404, 'not_found'],
])

const app = await createApp({
  controllers: [UserController],
  renderProblem(problem, c, error) {
    const body: Record<string, unknown> = { error: codes.get(problem.status) ?? 'internal' }
    if (error instanceof ValidationException) body.issues = error.issues
    return c.json(body, problem.status as 400)
  },
})
```

`error` is what was thrown, or what `mapError` made of it, and `undefined` when no route
matched. Headers of the exception, such as `retry-after`, are added to the response.
Return nothing and the problem document is sent, so one status can keep it. An unknown
error arrives as a `500` problem without its message, as before.

## Everything else

| Thrown | Response |
|---|---|
| Hono's `HTTPException` | its own response if it has one, else a problem document with its status and its message, also for a `500`, as with Hino's exceptions. Give an internal error as `cause`, which is only logged |
| any other error | what `mapError` returns for it, else `500` with no detail, and the error is logged with the method and path |
| no route matched | `404` problem document |

An unknown error never sends its message to the client, so a stack trace or a connection
string cannot leak.

An error keeps the headers that middleware or the handler had set, such as cookies, but not those
that were about the lost answer: its length, its `etag`, its `content-disposition`. Of its
`cache-control` only what forbids stays (`no-store`, `no-cache`, `private`, `must-revalidate` and an age
of 0), so that no cache keeps the error.

## Example

The [errors example](../examples/errors/app.ts) has the built-in exceptions, an error class of its own and
`mapError`, with a test of the problem documents.

All the examples are described in [Examples](examples.md).

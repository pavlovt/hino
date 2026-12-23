# Errors

This page is about API routes. An error on a page, a route with `@Render()`, is shown as
a page: see [Views](views.md#error-pages).

Throw an exception anywhere: in a handler, a service or a guard. Hino answers with
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) `application/problem+json`.

```ts
import { ConflictException, NotFoundException } from 'hino'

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
import { ConflictException, createApp, NotFoundException } from 'hino'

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

A [plugin](plugins.md) can bring a mapper for its own errors. Those are asked after the
application's.

## Everything else

| Thrown | Response |
|---|---|
| Hono's `HTTPException` | its own response if it has one, else a problem document with its status |
| any other error | what `mapError` returns for it, else `500` with no detail, and the error is logged with the method and path |
| no route matched | `404` problem document |

An unknown error never sends its message to the client, so a stack trace or a connection
string cannot leak.

## Example

The [errors example](../examples/errors/app.ts) has the built-in exceptions, an error class of its own and
`mapError`, with a test of the problem documents.

All the examples are described in [Examples](examples.md).

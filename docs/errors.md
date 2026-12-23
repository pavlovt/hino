# Errors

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

## Everything else

| Thrown | Response |
|---|---|
| Hono's `HTTPException` | its own response if it has one, else a problem document with its status |
| any other error | `500` with no detail, and the error is logged with the method and path |
| no route matched | `404` problem document |

An unknown error never sends its message to the client, so a stack trace or a connection
string cannot leak.

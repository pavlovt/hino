# Validation and contracts

A route's schemas are its contract. They validate the request, give the handler its types
and filter the response. Any [Standard Schema](https://standardschema.dev) library works;
the examples use zod.

```ts
import { Controller, type Input, Post } from 'hino'
import { z } from 'zod'

const createNote = {
  params: z.object({ id: z.coerce.number().int() }),
  query: z.object({ notify: z.coerce.boolean().default(false) }),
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

| Key | Validated value |
|---|---|
| `params` | path parameters |
| `query` | query string; a repeated key becomes an array |
| `headers` | request headers, names in lower case |
| `body` | JSON, or form fields for `multipart/form-data` and `application/x-www-form-urlencoded` |
| `response` | the value the handler returns |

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

## The response schema

The returned value is passed through `response` before it is sent. With zod, valibot and
arktype object schemas, fields that are not declared are removed, so `internalFlag` above
never leaves the server. This is the cheap way to make sure a password hash cannot leak.

If the value does not match the schema, the client gets a `500` without details and the
mismatch is logged with the route's name. Empty results are not checked.

Turn it off for the whole app when you measure it to matter:

```ts
const app = await createApp({ controllers, validateResponses: false })
```

## Cost

A route without schemas does no validation work at all. With schemas, the cost is the
schema library's own; see [Performance](performance.md).

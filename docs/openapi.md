# OpenAPI

Routes already carry their schemas, so the API description is generated, not written.
`hino/openapi` builds an OpenAPI 3.1 document from the route table.

```ts
import { createApp } from 'hino'
import { openapi } from 'hino/openapi'

const app = await createApp({
  controllers,
  plugins: [
    openapi({
      info: { title: 'Shop API', version: '1.0.0' },
      ui: 'docs', // Swagger UI at /docs; needs @hono/swagger-ui
    }),
  ],
})
```

`GET /openapi.json` returns the document. It is built on the first request and kept.

## What comes from the routes

| In the document | Taken from |
|---|---|
| path and method | the route; `:id` becomes `{id}` |
| path, query and header parameters | the `params`, `query` and `headers` schemas |
| request body | the `body` schema |
| success response | the `response` schema, with the route's status (`201` for `@Post`, or `@HttpCode`) |
| `400` response | added when the route validates anything |
| `403` response | added when the route has guards |
| `401` response and `security` | added to guarded routes when you pass `security` |
| tag | the controller's name without `Controller` |
| `operationId` | `ControllerName_method` |

Routes marked `@Public()` get no security requirement. Error responses refer to a shared
`Problem` schema, the [problem document](errors.md) Hino sends.

### Streams

A route with `@Sse()` is documented with a `text/event-stream` response. OpenAPI 3.1 has no
way to describe the events of a stream, so the `response` schema, which describes one
event's data, is given as the extension `x-event-schema` of that response.

## Security schemes

```ts
openapi({
  info,
  securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
  security: [{ bearer: [] }], // for every guarded route
})
```

## Decorators

For what the schemas cannot say:

```ts
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from 'hino/openapi'

@Controller('users')
@ApiTags('Accounts')
@ApiResponse({ status: 429, description: 'Too many requests' }) // every route of the controller
class UserController {
  @Get(':id', getUser)
  @ApiOperation({ summary: 'One user', description: 'Looks a user up by id.', operationId: 'getUser' })
  @ApiResponse({ status: 404, description: 'No such user' })
  get({ params }: Input<typeof getUser>) {}

  @Delete(':id')
  @ApiSecurity('apiKey')
  @ApiResponse({ status: 204, description: 'Deleted' })
  remove() {}
}
```

| Decorator | Use |
|---|---|
| `@ApiTags(...names)` | on a controller or a route; both apply |
| `@ApiOperation({ summary, description, operationId, deprecated })` | on a route |
| `@ApiResponse({ status, description, schema, contentType })` | on a controller or a route; `schema` is a Standard Schema or a JSON Schema object |
| `@ApiSecurity(scheme, scopes)` | replaces the default requirement |
| `@ApiExcludeEndpoint()`, `@ApiExcludeController()` | leave routes out |

## Schema libraries

The JSON Schema comes from the schema library itself, through Standard JSON Schema. Zod 4
supports it. For a library that does not, pass a converter:

```ts
import { toJsonSchema } from '@valibot/to-json-schema'

openapi({ info, toJsonSchema: (schema) => toJsonSchema(schema as never) })
```

A schema that cannot be converted is documented as "any value", and the plugin logs which
route parts those are.

## Protecting the document

The document and the page are plain Hono routes, so guards do not apply to them. Put
middleware in front when they should not be public:

```ts
import { basicAuth } from 'hono/basic-auth'

openapi({ info, ui: 'docs', middleware: [basicAuth({ username, password })] })
```

Options: `path` (default `openapi.json`), `ui`, `middleware`, `servers`, `tags`.

## Without the plugin

`createOpenApiDocument` returns the document, for example to write it to a file in CI:

```ts
import { createOpenApiDocument } from 'hino/openapi'

const document = createOpenApiDocument(app, { info: { title: 'Shop API', version: '1.0.0' } })
writeFileSync('openapi.json', JSON.stringify(document, null, 2))
```

Plain Hono routes added on `app.hono` are not in the route table, so they are not in the
document.

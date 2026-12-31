# OpenAPI

Routes already carry their schemas, so the API description is generated, not written.
`hinojs/openapi` builds an OpenAPI 3.1 document from the route table.

```ts
import { createApp } from 'hinojs'
import { openapi } from 'hinojs/openapi'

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

`GET /openapi.json` returns the document. It is built on the first request and kept. The document
and the page have the paths that you give, without the app's `prefix`. When the app has `guards`,
[they run here too](#protecting-the-document).

## What comes from the routes

| In the document | Taken from |
|---|---|
| path and method | the route; `:id` becomes `{id}` |
| path, query, header and cookie parameters | the `params`, `query`, `headers` and `cookies` schemas |
| request body | the `body` schema, as `application/json`. As `multipart/form-data` when the schema has a file in it (`z.file()`), with the size and the types of each file. `@ApiBody()` for a route without the schema. Not required when the schema takes a request without a body |
| success response | the `response` schema, with the route's status (`201` for `@Post`, or `@HttpCode`) |
| one response for each status | the `responses` map; a `null` entry is a response without a body |
| `400` response | added when the route validates anything |
| `413` response | added when the route has a [body limit](validation.md#body-size), as every route that takes a body does by default |
| `415` response | added when the route has a `body` schema |
| `429` response | added when the route has a [rate limit](rate-limiting.md) |
| `Idempotency-Key` header, `409`, `422` and `503` responses | added when the route is [`@Idempotent()`](idempotency.md) |
| `403` response | added when the route has guards |
| `401` response and `security` | added to guarded routes when you pass `security` |
| | a status that the route declares in `responses` keeps its own schema |
| tag | the controller's name without `Controller` |
| `operationId` | `ControllerName_method` |

Routes marked `@Public()` get no security requirement. Error responses refer to a shared
`Problem` schema, the [problem document](errors.md) Hino sends.

### Streams

A route with `@Sse()` is documented with a `text/event-stream` response. OpenAPI 3.1 has no
way to describe the events of a stream, so the `response` schema, which describes one
event's data, is given as the extension `x-event-schema` of that response.

## API versions

With [API versions](controllers.md#api-versions), each operation has its version as the
extension `x-api-version`.

- With path versioning every version has its own path, so one document holds them all.
- With header and media-type versioning two versions of a route share a path and a method,
  and a document has room for one. Ask for the document of one version with
  `GET /openapi.json?version=2`, or build it with
  `createOpenApiDocument(app, { info, apiVersion: '2' })`. It holds the routes of that
  version and the routes without a version. With header versioning the version header is a
  required parameter of each versioned operation.
- With `apiVersion` in the options of the plugin there is only the document of that version, and
  `?version=` is not read.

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
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from 'hinojs/openapi'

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

  @Post('import')
  @ApiBody({ contentType: 'text/csv', schema: { type: 'string' } })
  import() {} // reads the body by itself, so it has no `body` schema
}
```

| Decorator | Use |
|---|---|
| `@ApiTags(...names)` | on a controller or a route; both apply |
| `@ApiOperation({ summary, description, operationId, deprecated })` | on a route |
| `@ApiResponse({ status, description, schema, contentType })` | on a controller or a route; `schema` is a Standard Schema or a JSON Schema object |
| `@ApiBody({ schema, contentType, description, required })` | on a route that reads its body by itself, such as a [streamed upload](uploads.md#large-files). It describes the body and checks nothing. `contentType` is `multipart/form-data` for a schema with a file in it, else `application/json` |
| `@ApiSecurity(scheme, scopes)` | on a controller or a route; replaces the default requirement. It also counts on a route without guards, whose middleware asks for the token: add the `401` of that middleware with `@ApiResponse()`. A `@Public()` route gets none |
| `@ApiExcludeEndpoint()`, `@ApiExcludeController()` | leave routes out |

## Schema libraries

The JSON Schema comes from the schema library itself, through Standard JSON Schema. Zod 4.2
and later support it. For a library that does not, pass a converter:

```ts
import { toJsonSchema } from '@valibot/to-json-schema'

openapi({ info, toJsonSchema: (schema) => toJsonSchema(schema as never) })
```

A schema that cannot be converted is documented as "any value", and the plugin logs which
route parts those are, with the library's reason when it gave one (Zod says so for a date
and for a transform). `onUnconverted(where, reason)` is called for each.

A path parameter is always required in OpenAPI, so a route with an optional one,
`/files/:id?`, is two paths in the document: `/files` and `/files/{id}`. With several,
`/files/:year?/:month?`, a later one needs those in front of it: `/files`, `/files/{year}` and
`/files/{year}/{month}`.

When two routes have the same path and method, as `@Get('files')` and `@Get('files/:id?')` do, the
document has the one that answers. When that one is left out of the document, so is the path. Of
`@Get(':id{[0-9]+}')` and `@Get(':id')` both answer, and the document has the one without a pattern.

## Protecting the document

The guards of the app run in front of the document and of the page, as they do for a
[mounted router](controllers.md#a-router-behind-guards):

| You write | Who gets in |
|---|---|
| nothing | whoever the app's `guards` let in. Everybody, when the app has none |
| `guards: [AdminGuard]` | the app's `guards` run first, then these |
| `public: true` | everybody: no guard runs, the app's included |

With `requireGuards` the app does not start when there is neither a guard nor `public: true`.
`app.mounts()` lists the document and the page, each with its guards.

**A browser sends no token when it opens a page.** So when the guard of your app reads a bearer
token, nobody can open the page. A guard that reads a session cookie has no such problem. For a token, make
both `public`, and put middleware in front if not everybody may read them:

```ts
import { basicAuth } from 'hono/basic-auth'

openapi({ info, ui: 'docs', public: true, middleware: [basicAuth({ username, password })] })
```

- **`middleware` runs after the guards**, and is not a guard: `requireGuards` does not see it, so an
  app with that option needs `public: true` too, as above. Without `public: true` a caller must pass
  the guards **and** the middleware.
- **The guards cover a `GET` of these paths and nothing else.** With `ui: 'docs'` a route of your own at
  `/docs/guide` keeps the guards that it has. A `@Get()` or `@All()` of a controller at the very same
  path stops the boot, since it would never answer.
- **No other site can show the page in a frame.** It is sent with `X-Frame-Options: DENY` and
  `Content-Security-Policy: frame-ancestors 'none'`.

Options: `path` (default `openapi.json`), `ui`, `uiAssets`, `guards`, `public`, `middleware`, `servers`,
`tags`, `apiVersion`.

The page loads Swagger UI from jsDelivr: one fixed version, with an `integrity` that lets the
browser run it only unchanged. To serve it yourself, for a network without internet or a strict
`Content-Security-Policy`, install `swagger-ui-dist` and say where its files are:

```ts
import { serveStatic } from '@hono/node-server/serve-static'

openapi({ info, ui: 'docs', uiAssets: '/swagger' })

// After createApp:
app.hono.use(
  '/swagger/*',
  serveStatic({
    root: './node_modules/swagger-ui-dist',
    rewriteRequestPath: (path) => path.replace('/swagger', ''),
  }),
)
```

The page has a small inline script of its own, which such a policy has to allow. The guards of the
page also run in front of the two files that it loads from your app, `swagger-ui.css` and
`swagger-ui-bundle.js`.

## Without the plugin

`createOpenApiDocument` returns the document, for example to write it to a file in CI:

```ts
import { createOpenApiDocument } from 'hinojs/openapi'

const document = createOpenApiDocument(app, { info: { title: 'Shop API', version: '1.0.0' } })
writeFileSync('openapi.json', JSON.stringify(document, null, 2))
```

Plain Hono routes added on `app.hono` are not in the route table, so they are not in the
document.

## Example

The [openapi example](../examples/openapi/app.ts) has the document, the Swagger UI page and the `@Api...`
decorators, with a test of the document.

All the examples are described in [Examples](examples.md).

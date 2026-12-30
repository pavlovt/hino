# Typed client

`hinojs/client` calls your API through the controllers' own methods. The input and result
types come from the controller classes, so a change on the server is a compile error in
the code that calls it. There is no code generation step for the types.

```ts
// server/api.ts
import { OrderController } from './orders.controller.js'
import { UserController } from './users.controller.js'

export const api = { users: UserController, orders: OrderController }
export type Api = typeof api
```

```ts
// web/client.ts
import { createClient } from 'hinojs/client'
import type { Api } from '../server/api.js'
import manifest from './api-manifest.json' with { type: 'json' }

export const client = createClient<Api>(manifest, { baseUrl: 'https://api.example.com' })

const user = await client.users.get({ params: { id: 7 } }) // typed from UserController.get
const made = await client.users.create({ body: { email: 'ada@example.com' } })
```

The client module imports only types from the server, so no server code reaches the
browser bundle.

## The manifest

Types disappear when the code is compiled, so the client also needs to know that
`users.get` means `GET /users/:id`. That is the manifest: a small JSON object, made from
the route table.

```ts
// server/scripts/write-manifest.ts
import { createClientManifest } from 'hinojs/client/manifest'

const app = await createApp({ controllers: Object.values(api), logger: false })
writeFileSync('web/api-manifest.json', JSON.stringify(createClientManifest(app, api), null, 2))
await app.close()
```

Run it when routes change, or in the build. A method that is missing from the manifest
fails with an error that says so.

With [API versions](controllers.md#api-versions) the manifest also holds what selects the
version of each route: the path for path versioning, or the header to send for the other
two kinds. A call needs nothing extra: `client.usersV2.list()` asks for version 2.

A handler with several versions has one method on the client, which calls the first
version listed. For another one, make the manifest of that version:

```ts
createClientManifest(app, api, { apiVersion: '2' })
```

It holds each handler's route of version 2 and the routes without a version, as the
[OpenAPI document](openapi.md#api-versions) of one version does.

## Inputs

A call takes the same parts as the route: `params`, `query`, `headers`, `cookies`, `body`.

- For a handler typed with `Input<typeof schemas>`, each part has the type its schema
  *accepts*. With `z.coerce.number().default(1)` the client may pass a number, a string or
  nothing.
- A part is required when its schema requires something. A route with no required part can
  be called without arguments: `client.users.list()`.
- For a handler with a hand-typed input, the declared parts are used as they are.

Path parameters are encoded, arrays in `query` become repeated keys, and `body` is sent as
JSON. A path parameter cannot be empty, or `.` or `..`, and a wildcard cannot start or end
with `/`: the request would go to another path than the route's. Of several optional ones,
`/files/:year?/:month?`, a `month` without a `year` throws, since it would arrive as the year.

**Files and forms.** A body with a `File` or a `Blob` in it is sent as
`multipart/form-data`, since JSON has no word for a file: the field names are the
object's, a list is one field several times, a date is its ISO text, and a nested object is
JSON in its field. A form has no way to say "an empty list": the field is then missing, so
make such a list optional on the server.

```ts
const upload = { body: z.object({ title: z.string(), file: z.file() }) }

await client.documents.add({ body: { title: 'Plan', file: input.files[0] } })
```

A route that [streams its upload](uploads.md#large-files) has no `body` schema, so its `body` is
not typed: pass a `FormData`, with the fields that the handler needs first in front of the files.

`body` may also be a `FormData` or a `URLSearchParams` that you filled in yourself, on any
route; it is sent as it is. `cookies` are sent as a `Cookie` header. A browser ignores that header and sends its
own cookies, so in a browser leave the part out when its schema allows it, or pass the
values only to satisfy the type. A cookie that is `undefined` or `null` is left out, and those of a
`cookie` header in `headers` are sent too, unless the call names the same one.

## Results

A call resolves to the handler's return value as it arrives through JSON: a `Date` is a
`string`. A handler that returns nothing resolves to `undefined`.

The type is the handler's return type. If a `response` schema removes fields that the
handler returns, type the handler's return value as the response type so the client does
not see them: `get(...): z.infer<typeof User> { ... }`.

A route with [`responses`](validation.md#more-than-one-response) resolves to the status
together with the data, typed from the schemas, so a check of the status narrows the data:

```ts
const result = await client.reports.create({ body: { rows: 50_000 } })
if (result.status === 202) {
  console.log(result.data.jobId)
} else if (result.status === 201) {
  console.log(result.data.url)
}
```

A status of 400 or above is still thrown as a `ClientError`.

## Streams

A call to an [`@Sse()` route](streaming.md) resolves, once the status has arrived, to an
async iterable of the events' data:

```ts
for await (const { text } of await client.posts.summary({ params: { id: 7 } })) {
  output.append(text)
}
```

The type of `text` comes from what the handler yields. Leaving the loop early closes the
connection, and so does the `signal` option. An error before the first event rejects the
call; an error inside the stream is thrown by the loop. Both are a `ClientError`. The names
and ids of events are not passed on: where they matter, read the response yourself.

## Sockets

A call to a [`@Socket()` route](websockets.md) returns at once, and not a promise: a socket that
connects, and connects again by itself.

```ts
const room = client.chat.join({ params: { room: 'lobby' } })
room.on('said', show)
room.send('say', { text: 'Hello' })
```

What it sends and what `on` gets have the types of the route's schemas. When it connects again, and
which tokens can be sent, is in [WebSockets](websockets.md#the-client).

## GraphQL

A [GraphQL endpoint](graphql.md) has a client of its own, `createGraphqlClient`. Its queries are objects, and the type of
the answer comes from a file that the server makes from the schema:

```ts no-check
import { createGraphqlClient } from 'hinojs/client'
import { schema } from './graphql-schema.js'

const gql = createGraphqlClient(schema, { baseUrl: 'https://api.example.com' })
const { book } = await gql.query({ book: { $: { id: '7' }, title: true } })
```

The same client has `send` for a query or a mutation that another tool made, such as gql.tada, and `listen` for a
subscription. The type of the answer is then that of the document.

See [Types for the front end](graphql.md#types-for-the-front-end) and
[GraphQL text](graphql.md#graphql-text-with-gqltada).

## Errors

A call throws a plain `Error`, before any request is made, when a path parameter is missing,
or is `.` or `..` (in a URL those would name another route). Header names have no case: a
header of a call replaces the default one of the same name, however each is written.

Any response outside 200 to 299 throws a `ClientError`:

```ts
import { ClientError } from 'hinojs/client'

try {
  await client.users.create({ body: { email: 'taken@example.com' } })
} catch (error) {
  if (error instanceof ClientError && error.status === 409) {
    error.problem // the problem document: { title, status, detail, ... }
  }
}
```

### What a page shows of a refusal

`refusalOf()` reads every way that the server refuses a call into one shape: `status`, `message`, `reason` (when
the application put one beside the message) and `issues`, one `{ path, message }` for each value that is not right.

```ts
import { refusalOf } from 'hinojs/client'

try {
  await client.users.create({ body: { email: 'taken@example.com' } })
} catch (error) {
  const refusal = refusalOf(error)
  if (!refusal) throw error // a fault of the server, the network, an abort: nothing to show as it is
  refusal.message ?? 'That was not accepted' // 'Request validation failed', or the detail of your exception
  refusal.issues.find((issue) => issue.path === 'email')?.message
}
```

It takes:

- what `createClient()` throws, and what [`createGraphqlClient()`](graphql.md#when-it-fails) throws;
- the `errors` of a GraphQL call with `partial: true`: `refusalOf(errors)`, by the first of them.

`message` is what the server said for a person: the `detail` of the problem document, else its `title`, or the
message of the GraphQL error. It is `undefined` when the server said nothing, as with the `413` page of a proxy,
so give a text of your own.

A call that you send with `fetch`, such as an upload, gives a `Response`, which `refusalOf()` takes for no
refusal. `refusalIn()` reads one, and is async:

```ts
import { refusalIn } from 'hinojs/client'

async function upload(form: FormData, show: (text: string) => void, done: () => void) {
  const response = await fetch('/api/photos', { method: 'POST', body: form })
  if (!response.ok) {
    const refusal = await refusalIn(response)
    // A 5xx is no refusal: it is thrown, and never taken for done.
    if (!refusal) throw new Error(`The upload failed with status ${response.status}`)
    return show(refusal.message ?? 'The photo was not accepted')
  }
  done()
}
```

It reads a copy of the body, so you can still read the response after it. Call it before you read the body:
after that only the status is left.

Only a status from 400 to 499 is a refusal. For an answer of 500 or more it gives `undefined`, so the text of a
fault of the server is not shown as if it were meant for a person; `ClientError.status` still has the status. It
gives `undefined` for an error of GraphQL without a `status` too, such as a query that does not fit the schema.
`issues` are the `issues` of your exception, or the `errors` of a request that failed its schemas, which also
have `in`: `body`, `query`, ...

## Options

```ts
createClient<Api>(manifest, {
  baseUrl: 'https://api.example.com', // default: relative URLs, the page's own origin
  headers: async () => ({ authorization: `Bearer ${await getToken()}` }),
  fetch: customFetch,
  WebSocket: customWebSocket, // default: the global one
})

await client.users.get({ params: { id: 7 } }, { signal, headers: { 'x-trace': id } })
```

## A call for another client

`request()` of a method gives the call as it would be sent, at once and without sending it: the URL,
the method, the headers and the body. It is for a client that sends and keeps the answer itself, such as
[torioki](https://pavlovt.github.io/projects/torioki/), whose `query` takes it as its source. A front
end in React, Vue or Angular does so in [re-runes and torioki](re-runes.md).

```ts
const request = client.users.get.request({ params: { id: 7 } })
// { url: 'https://api.example.com/users/7', method: 'GET', headers: { accept: '…' } }
```

The type of what comes back travels with it: `ClientRequest<T>` has the type of the body of a `2xx`
answer, for a stream of events a `ReadableStream`. The `headers` of `createClient()` are in it when they
are an object, or a function that gives one at once. A function that gives a promise throws here: give
those headers to the client that sends. A socket has no `request()`.

## In tests

The same client can call an app in-process, which gives typed integration tests:

```ts
const app = await createTestApp({ controllers: [UserController] })
const client = createClient<{ users: typeof UserController }>(
  createClientManifest(app, { users: UserController }),
  { baseUrl: 'http://test', fetch: (url, init) => app.request(url, init) },
)

expect(await client.users.get({ params: { id: 7 } })).toMatchObject({ id: 7 })
```

## Limits

- The client project must be able to type-check the server's controller files: one
  repository, compatible TypeScript settings.
- Every public method of a controller appears on the client type; only routes work.
- `@All` routes, and a second route on the same method, are not in the manifest. A route
  with several versions is in it with the first, or with the one of `apiVersion`.
- For other languages, or clients outside the repository, generate one from the
  [OpenAPI document](openapi.md) instead.

## Example

The [client example](../examples/client/app.ts) has a server and a client that calls it through the
controller's types, with a test.

All the examples are described in [Examples](examples.md).

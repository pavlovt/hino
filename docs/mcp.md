# MCP: routes as tools for AI agents

An AI agent can call your routes as tools. `@Tool()` marks a route, and the `mcp()` plugin
serves the marked routes over the [Model Context Protocol](https://modelcontextprotocol.io)
(MCP), which agents such as Claude speak.

```powershell
pnpm add @modelcontextprotocol/sdk
```

```ts
import { Controller, createApp, Get, type Input, inject, Post } from 'hinojs'
import { mcp, Tool } from 'hinojs/mcp'
import { z } from 'zod'

const search = {
  query: z.object({ status: z.enum(['open', 'closed']).optional().describe('Leave out for all tickets') }),
}
const comment = {
  params: z.object({ id: z.coerce.number().int().describe('The ticket number') }),
  body: z.object({ text: z.string().min(1).describe('The comment, as plain text') }),
}

@Controller('tickets')
export class TicketController {
  private tickets = inject(Tickets)

  @Get('', search)
  @Tool({ description: 'Lists support tickets. Use it to find a ticket number.' })
  search({ query }: Input<typeof search>) {
    return this.tickets.search(query.status)
  }

  @Post(':id/comments', comment)
  @Tool({ name: 'add_comment', description: 'Adds a comment to a ticket.' })
  comment({ params, body }: Input<typeof comment>) {
    return this.tickets.comment(params.id, body.text)
  }

  // No @Tool(): an agent cannot call this one.
  @Get('export')
  export() {
    return this.tickets.all()
  }
}

const app = await createApp({
  controllers: [TicketController],
  plugins: [mcp({ name: 'support-desk', version: '1.0.0' })],
})
```

The endpoint is `/mcp`, under the app's `prefix`. Give its address, such as
`https://api.example.com/mcp`, to an MCP client. When the app has `guards`, they run in front of it:
see [Who may use the endpoint](#who-may-use-the-endpoint).

## A tool is a route

A tool call is turned into a request and sent through the app. So everything a route has
applies to the tool, and nothing is written twice:

- the route's **schemas** check the arguments,
- its **guards** and **middleware** run, and `requireGuards` covers it,
- its **`response` schema** filters what goes back,
- its **errors** are the same [problem documents](errors.md),
- its [**rate limit**](rate-limiting.md) counts the call, for the client that sent it.

### The call reaches that route or none

The arguments are a part of the path, and the path may be that of something else. The caller then
gets a `404`, and the log one warning for each tool and path. The version of the route is its own
too, whatever version header the caller sends.

- **Another route of a controller** never runs: `{ id: 'export' }` for `/users/:id` when there is a
  route `/users/export`. Nor does it when middleware sends another request to the app, as
  `methodOverride()` does.
- **A plain Hono handler** that takes only `c`, also in a [mounted router](controllers.md), does
  not run.
- **A function that takes `next`** may be middleware or answer by itself, and Hono does not tell
  which. So it runs, and when it answers with a status below 400 in the place of the route, the
  caller does not get that answer. **What it did before it answered stays done.** This is so for a
  router or `mount(other.fetch)` behind a wildcard such as `/users/*`: do not put a tool's route
  under one that changes something.
- **Middleware whose fixed path an argument names** runs for a `GET` only. With
  `use('/api/*', cors())`, a tool for `POST /:slug` refuses the slug `api`. Middleware with a
  narrower pattern, `/users/:id{[0-9]+}` or `/:lang{en|de}/*`, runs for every method.
- **A response cache in front of the route**, in the app's `middleware`, answers without the route,
  and its guards, so its answer is refused as well. Put it on the route: `@Use(cache(...))`.
- **Middleware that asks the app for something else** before it calls `next()` gets a `404` there
  during a call, from a route or a plain handler. Another app in the process may be asked, and a
  handler, a guard and `@Use()` middleware of the route may ask for anything. A mounted router that
  middleware calls by itself, `router.fetch(...)`, is not the app: what it does is not prevented.
- **A call that was answered without its route**, by a timeout in front of it for example, is over.
  What middleware does for it later reaches nothing at the path of the call, also not the route.
- **What middleware refuses** with a status of 400 and above is the result of the call.

A call to a `POST` without a body schema says `Content-Type: application/json` all the same.
Without it Hono's `csrf()` would take the call for a browser's form and refuse it; a real form of
another site stays refused.

Nothing is a tool by default. A route without `@Tool()` is not listed and cannot be
called.

## What the model sees

| | Comes from |
|---|---|
| name | `name`, or the controller and the method: `TicketController.search` is `ticket_search` |
| description | `description`. Say what the tool does and when to use it: the model chooses by it |
| title | `title`: a name for people, shown by clients that list tools |
| arguments | the route's `params`, `query` and `body`, as one object |
| an argument's description | `.describe()` in the schema |
| result schema | the route's `response` schema, when it is an object |
| hints | the HTTP method |

**One object of arguments.** A model does not know about paths and bodies. For
`POST /tickets/:id/comments` above the arguments are `{ id, text }`, and Hino puts `id` in
the path and `text` in the body. For that, each name can be used once: the same name in
`params` and `body` stops the boot, and so does a `body` schema on a `GET`. `headers` and `cookies` schemas are not arguments. A path
argument of `.` or `..` is answered as a `400` and no request is made: in a URL it would
name another route. So is an optional one whose neighbour in front is left out: with
`/files/:year?/:month?`, a `month` alone would arrive as the year.

**Hints.** A client may use them to decide whether to ask a person first.

| Method | Hints |
|---|---|
| `GET` | read-only |
| `POST`, `PATCH` | changes something |
| `PUT` | changes something; calling it again changes nothing more |
| `DELETE` | may destroy; calling it again changes nothing more |

Give `annotations` in `@Tool()` when the method says the wrong thing, such as a `POST`
that only searches:

```ts
import { Tool } from 'hinojs/mcp'

@Controller('tickets')
export class TicketController {
  private tickets = inject(Tickets)

  @Post('search', advancedSearch)
  @Tool({ description: 'Searches tickets by several fields.', annotations: { readOnlyHint: true } })
  advancedSearch({ body }: Input<typeof advancedSearch>) {
    return this.tickets.find(body)
  }
}
```

## Results and errors

The route's JSON goes back as the tool's result. An error goes back as a result too, marked
as an error, with the problem document as its text:

```json
{ "type": "about:blank", "title": "Not Found", "status": 404, "detail": "There is no ticket 9" }
```

The model reads it and can try again: a `400` lists the fields that were wrong. So write
the `detail` of an exception for a reader who will act on it.

## Who is calling

A tool call carries the `Authorization` header of the client's request, so a guarded
route sees the caller as it does over HTTP, with no more code. That holds for the guards
of [`hinojs/auth`](auth.md) too: `jwtAuth()` reads the token from that header.

```ts
import { UseGuards } from 'hinojs'
import { Tool } from 'hinojs/mcp'

@Controller('tickets')
export class TicketController {
  private tickets = inject(Tickets)

  @Post(':id/comments', comment)
  @UseGuards(StaffGuard) // reads the Authorization header
  @Tool({ name: 'add_comment', description: 'Adds a comment to a ticket. Staff only.' })
  comment({ params, body }: Input<typeof comment>) {
    return this.tickets.comment(params.id, body.text)
  }
}
```

Where the endpoint is open to a caller without the header, the call comes back as a `401` error result.
`forward` names other headers to pass on, in place of the default:

```ts
import { mcp } from 'hinojs/mcp'

mcp({ name: 'support-desk', version: '1.0.0', forward: ['authorization', 'x-api-key'] })
```

## Who may use the endpoint

The endpoint is mounted as a router in [`mount`](controllers.md#a-router-behind-guards) is. The app's
`guards` run in front of it, then those of the option `guards`, and `public: true` runs none. They run at
the path of the endpoint alone, not for what is below it. With `requireGuards` an endpoint that has neither
stops the boot. `app.mounts()` lists it with its guards.

```ts
import { createApp } from 'hinojs'
import { mcp } from 'hinojs/mcp'

const app = await createApp({
  controllers: [TicketController],
  guards: [AuthGuard],
  plugins: [mcp({ name: 'support-desk', version: '1.0.0', guards: [StaffGuard] })],
  requireGuards: true,
})
```

These guards run for every request to the endpoint: when a client connects, for the lists, and for each
call. Whoever they let pass can read the names, descriptions and schemas of all tools, resources and
prompts, also of those whose guards would refuse the call.

- **A call is asked about twice.** The guards of the endpoint run first, and then the guards of the tool's
  route, the app's among them, for the request that the call becomes. A route that is `@Public()` still
  needs a caller here, unless the endpoint is public.
- **The endpoint sees more than the route.** A guard in front of the endpoint reads the whole request of
  the client. The route gets only the headers in `forward`. So when a guard of the app reads another
  header, such as `x-api-key`, add it to `forward`: otherwise a caller may connect, and each call is a `401`
  error result.
- **A refusal is an answer of HTTP,** not a result for the model. A `401` with a `WWW-Authenticate`
  header reaches the client as the guard made it, and an MCP client starts its sign-in from that header.
- **A wrong origin and a body that is too large** are refused before any guard is asked. A body that does
  not say its length is counted while it is read, so a guard that reads it gets no more than the limit.

`public: true` is right in two cases. The first is a server whose list of tools anyone may read; each tool
still has the guards of its route. The second is an endpoint that `middleware` closes, since `requireGuards`
does not see middleware:

```ts
import { mcp } from 'hinojs/mcp'
import { bearerAuth } from 'hono/bearer-auth'

mcp({
  name: 'support-desk',
  version: '1.0.0',
  public: true, // no guard: the middleware asks for the token
  middleware: [bearerAuth({ token: config.MCP_TOKEN })],
})
```

## Resources

A resource is something an application reads to give to a model: a document, a record.
`@Resource()` marks a `GET` route, with a fixed URI or a template:

```ts
import { Controller, Get, type Input } from 'hinojs'
import { Resource } from 'hinojs/mcp'
import { z } from 'zod'

const byId = { params: z.object({ id: z.coerce.number().int() }) }

@Controller('tickets')
export class TicketController {
  private tickets = inject(Tickets)

  @Get(':id', byId)
  @Resource({ uri: 'desk://tickets/{id}', description: 'One support ticket' })
  one({ params }: Input<typeof byId>) {
    return this.tickets.find(params.id)
  }
}
```

Reading it is a request to the route, so guards, validation, the response schema and the
caller's headers apply as for a tool. The content is the route's JSON or text; its type is
`mimeType`, or the response's. Binary content is refused. A route's `404` is "resource not
found", a `400` is "invalid params", and the problem document is in the error's `data`.

In a template, `{name}` stands for a path parameter or a query field of the route, and every
required one must be there. Two of them need text between. A value ends where the text behind it
begins: `v1.2` in `desk://files/{name}.json` is read too, where no other template matches the URI
as it is. A value is one part of a path: an
empty one, `.`, `..`, and one with `/`, `\` or a NUL byte, encoded or not, are refused
before the route is called. A URI has at most 2048 characters.

## Prompts

A prompt is a ready question that a person picks in the client. `@Prompt()` marks a route:
its arguments are the route's `params`, `query` and `body`, as for a tool, and it returns
one text of the user, or a list of `{ role, text }` with the roles `user` and `assistant`.

```ts
import { Controller, type Input, Post } from 'hinojs'
import { Prompt } from 'hinojs/mcp'
import { z } from 'zod'

const about = { body: z.object({ id: z.coerce.number().int().describe('The ticket number') }) }

@Controller('prompts')
export class PromptController {
  @Post('reply', about)
  @Prompt({ name: 'reply', description: 'Drafts a reply to a ticket' })
  reply({ body }: Input<typeof about>) {
    return `Write a polite reply to ticket ${body.id}.`
  }
}
```

The arguments of a prompt are strings in MCP, so use `z.coerce` for a number. An argument that
is an object or a list stops the boot.

Resources and prompts are listed to whoever [may use the endpoint](#who-may-use-the-endpoint), as tools
are. With `public: true` that is anyone. Reading one runs the route's guards.

## Options

| Option | What it is |
|---|---|
| `name`, `version` | the server's name and version, as a client shows them |
| `path` | where the endpoint is, under the app's prefix. Default `/mcp`. Leave the prefix out: with it in the path the boot stops |
| `instructions` | told to the model once, when a client connects: what the tools are for |
| `forward` | request headers passed on to the route. Default `['authorization']` |
| `guards` | guards in front of the endpoint, after the app's |
| `public` | `true`: no guard runs in front of the endpoint, the app's included. The guards of a tool's route still run |
| `middleware` | Hono middleware in front of the endpoint, after its guards. The size of the body is checked again when a guard or the middleware has replaced the body |
| `allowedOrigins` | the `Origin` values a page may call from, or a function `(origin, c) => boolean`. Default: none |
| `allowedHosts` | the `Host` values the endpoint answers to, with the port, in any case. Default: any |
| `toJsonSchema` | JSON Schema for a schema library that does not make it itself |
| `apiVersion` | the version of the API that the tools call, for routes with several |
| `bodyLimit` | the largest request body the endpoint reads, in bytes. Default 1 MiB; `false` for none. The app's own `bodyLimit` does not cover the endpoint, and it does cover the tool call: arguments over the limit of the route, 1 MiB by default, are a `413` for the model |

**A browser is refused** with a `403` unless `allowedOrigins` has the origin of its page. Otherwise
any site that is open in a browser could call the endpoint, on localhost too. Agents and SDKs
outside a browser send no `Origin` and are not affected; a web page, a browser extension and a
webview, such as a panel of an editor, do send one. A page also needs CORS: put `cors()` in the
`middleware` of `createApp`, not of `mcp()`. The origin and the guards are checked before the middleware
of `mcp()` runs. So with `cors()` there the guards refuse the browser's preflight, which carries no token,
and a page that `allowedOrigins` does not have sees only a CORS error, and not the `403` that says why. An
empty list allows none, of origins and of hosts.

## The same tools without MCP

When your own code calls a model, it does not need the protocol. `tools(app)` returns the
same list, each with an `execute` that calls the route:

```ts
import { tools } from 'hinojs/mcp'

for (const tool of tools(app)) {
  console.log(tool.name, tool.description, tool.inputSchema)
}

const [search] = tools(app)
const result = await search!.execute({ status: 'open' }, { headers: { authorization: `Bearer ${token}` } })
// { status: 200, isError: false, data: [...] }
```

The second argument of `execute` takes `headers` for the request to the route, a `signal`
that stops it, and `env`, the runtime's bindings for a route that reads `c.env`. In a handler,
`from: c` says which request the call is made for: `clientAddress()` in the route and a rate
limit then see that request's client.

`name`, `description` and `inputSchema` are what an LLM API takes as a tool definition. With
the tool runner of the Claude SDK (`@anthropic-ai/sdk`):

```ts no-check
import Anthropic from '@anthropic-ai/sdk'
import { betaTool } from '@anthropic-ai/sdk/helpers/beta/json-schema'
import { tools } from 'hinojs/mcp'

const client = new Anthropic()

const message = await client.beta.messages.toolRunner({
  model: 'claude-opus-5-6',
  max_tokens: 16000,
  messages: [{ role: 'user', content: 'Which tickets are still open?' }],
  tools: tools(app).map((tool) =>
    betaTool({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      run: async (input) => {
        const result = await tool.execute(input, { headers: { authorization: `Bearer ${token}` } })
        // A thrown error is sent to the model as an error result.
        if (result.isError) throw new Error(JSON.stringify(result.data))
        return JSON.stringify(result.data ?? null)
      },
    }),
  ),
})
```

## Mistakes that stop the boot

- two tools with the same name,
- a name used in two of `params`, `query` and `body`,
- a `params`, `query` or `body` schema that is not an object with named fields,
- a schema that cannot be turned into JSON Schema, with the library's reason (Zod 4.2 makes
  JSON Schema, though not for a date or a transform; for a library that makes none, pass
  `toJsonSchema`),
- `@Tool()` on a stream (`@Sse()`), on a page (`@Render()`), on `@All()` or on a path with `*`.

## Limits

- **No subscriptions** to resources, no completion of arguments, and only text content.
  `tools(app)` gives tools only.
- **No files.** The arguments are JSON, so a route with a file in its `body` schema refuses
  every call of its tool.
- **No session and no stream.** Each request to the endpoint is answered by itself, with
  JSON, so the app can run as several instances with no shared state. The server sends
  nothing on its own: no progress messages, no notice that the list of tools changed.
- **A route with several versions is one tool**, for the first version listed, or for the
  one of `apiVersion`: `mcp({ ..., apiVersion: '2' })` and `tools(app, { apiVersion: '2' })`
  give the tools of version 2 and of the routes without a version.
- **Middleware of the app runs twice** for a tool call: once for the request to `/mcp` and
  once for the request to the route. A rate limit counts both.

## Testing

Call the route as in any test: that covers the tool's logic. To test the tool itself, use
`tools(app)`:

```ts
import { tools } from 'hinojs/mcp'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('the search tool finds open tickets', async () => {
  const app = await createTestApp(options)
  const search = tools(app).find((tool) => tool.name === 'ticket_search')!

  expect(search.inputSchema).toMatchObject({ properties: { status: { enum: ['open', 'closed'] } } })
  expect(await search.execute({ status: 'open' })).toMatchObject({ status: 200, isError: false })
})
```

The [mcp example](../examples/mcp/app.ts) has guarded tools and tests with a real MCP
client.

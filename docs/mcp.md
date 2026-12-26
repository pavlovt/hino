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

The endpoint is `/mcp`. Give its address, such as `https://api.example.com/mcp`, to an MCP
client.

## A tool is a route

A tool call is turned into a request and sent through the app. So everything a route has
applies to the tool, and nothing is written twice:

- the route's **schemas** check the arguments,
- its **guards** and **middleware** run, and `requireGuards` covers it,
- its **`response` schema** filters what goes back,
- its **errors** are the same [problem documents](errors.md),
- its [**rate limit**](rate-limiting.md) counts the call, for the client that sent it.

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
`params` and `body` stops the boot. `headers` and `cookies` schemas are not arguments. A path
argument of `.` or `..` is answered as a `400` and no request is made: in a URL it would
name another route.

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

Without the header the call comes back as a `401` error result. `forward` names other
headers to pass on, in place of the default:

```ts
import { mcp } from 'hinojs/mcp'

mcp({ name: 'support-desk', version: '1.0.0', forward: ['authorization', 'x-api-key'] })
```

The list of tools itself is open: anyone who reaches the endpoint can read the names and
schemas. To close the endpoint, put middleware in front of it:

```ts
import { mcp } from 'hinojs/mcp'
import { bearerAuth } from 'hono/bearer-auth'

mcp({
  name: 'support-desk',
  version: '1.0.0',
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
required one must be there. Two of them need text between. A value is one part of a path: an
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

Resources and prompts are listed to anyone who reaches the endpoint, as tools are: close it
with `middleware` if their names are not public. Reading one runs the route's guards.

## Options

| Option | What it is |
|---|---|
| `name`, `version` | the server's name and version, as a client shows them |
| `path` | where the endpoint is. Default `/mcp` |
| `instructions` | told to the model once, when a client connects: what the tools are for |
| `forward` | request headers passed on to the route. Default `['authorization']` |
| `middleware` | Hono middleware in front of the endpoint |
| `allowedOrigins`, `allowedHosts` | the `Origin` and `Host` values the endpoint answers to |
| `toJsonSchema` | JSON Schema for a schema library that does not make it itself |
| `apiVersion` | the version of the API that the tools call, for routes with several |
| `bodyLimit` | the largest request body the endpoint reads, in bytes. Default 1 MB; `false` for none. The app's own `bodyLimit` does not cover the endpoint, and it does cover the tool call: arguments over the limit of the route, 1 MiB by default, are a `413` for the model |

**An endpoint that a browser can reach**, on localhost too, should have `allowedOrigins`.
Without it, a page of another site that is open in the same browser can call the endpoint.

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
- a schema that cannot be turned into JSON Schema, with the library's reason (Zod 4 makes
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

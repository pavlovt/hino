import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { App } from 'hinojs'
import { tools } from 'hinojs/mcp'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

/** A real MCP client, connected to the app without a server. */
async function connect(app: App, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: async (input, init) => app.fetch(new Request(input as string | URL, init)),
      requestInit: { headers },
    }),
  )
  return client
}

const textOf = (result: unknown) =>
  JSON.parse((result as { content: Array<{ text: string }> }).content[0]!.text)

test('an agent sees the routes with @Tool(), and nothing else', async () => {
  const client = await connect(await createTestApp(options))

  const { tools: listed } = await client.listTools()

  // The default name is the controller and the method. The delete route is not a tool.
  expect(listed.map((tool) => tool.name)).toEqual(['ticket_search', 'get_ticket', 'add_comment'])
  expect(listed[2]).toMatchObject({
    description: 'Adds a comment to a ticket, signed by the caller. Staff only.',
    inputSchema: {
      properties: {
        id: { description: 'The ticket number' },
        text: { type: 'string', description: 'The comment, as plain text' },
      },
      required: ['id', 'text'],
    },
  })
  // From the HTTP method: a GET changes nothing.
  expect(listed[0]!.annotations).toEqual({ readOnlyHint: true })
})

test('a tool call runs the route: its schemas, its errors', async () => {
  const client = await connect(await createTestApp(options))

  const open = await client.callTool({ name: 'ticket_search', arguments: { status: 'open' } })
  expect(textOf(open)).toEqual([{ id: 1, subject: 'Cannot sign in', status: 'open' }])

  const one = await client.callTool({ name: 'get_ticket', arguments: { id: 2 } })
  expect(one.structuredContent).toMatchObject({ subject: 'Invoice is wrong', comments: [] })

  // An error is a result the model can read: the problem document, marked as an error.
  const missing = await client.callTool({ name: 'get_ticket', arguments: { id: 9 } })
  expect(missing.isError).toBe(true)
  expect(textOf(missing)).toMatchObject({ status: 404, detail: 'There is no ticket 9' })

  const invalid = await client.callTool({ name: 'ticket_search', arguments: { status: 'lost' } })
  expect(textOf(invalid)).toMatchObject({ status: 400, errors: [{ in: 'query', path: 'status' }] })
})

test('a guard sees who the agent acts for', async () => {
  const app = await createTestApp(options)

  const anonymous = await connect(app)
  const refused = await anonymous.callTool({ name: 'add_comment', arguments: { id: 1, text: 'Hi' } })
  expect(textOf(refused)).toMatchObject({ status: 401, detail: 'Sign in as staff' })

  // The client's Authorization header goes with every tool call.
  const ada = await connect(app, { authorization: 'Bearer token-of-ada' })
  const added = await ada.callTool({ name: 'add_comment', arguments: { id: 1, text: 'Reset the password' } })
  expect(added.structuredContent).toMatchObject({ comments: [{ by: 'ada', text: 'Reset the password' }] })
})

test('the same tools without MCP, for a model you call yourself', async () => {
  const app = await createTestApp(options)

  const [search] = tools(app)

  // name, description and inputSchema are what an LLM API takes as a tool definition.
  expect(search).toMatchObject({ name: 'ticket_search', inputSchema: { type: 'object' } })
  expect(await search!.execute({ status: 'closed' })).toEqual({
    status: 200,
    isError: false,
    data: [{ id: 2, subject: 'Invoice is wrong', status: 'closed' }],
  })
})

test('a ticket is a resource, and a reply is a prompt', async () => {
  const client = await connect(await createTestApp(options))

  const { contents } = await client.readResource({ uri: 'desk://tickets/1' })
  expect(contents[0]).toMatchObject({ uri: 'desk://tickets/1' })
  const prompt = await client.getPrompt({ name: 'reply', arguments: { id: '1' } })
  expect(prompt.messages[0]?.content).toMatchObject({ type: 'text' })
})

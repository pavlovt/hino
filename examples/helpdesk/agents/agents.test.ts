import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { App } from 'hinojs'
import { expect, test } from 'vitest'
import { testHelpdesk } from '../testing.js'

/** A real MCP client, connected to the app without a server. */
async function mcpClient(app: App, headers: Record<string, string>) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: async (input, init) => app.fetch(new Request(input as string | URL, init)),
    requestInit: { headers },
  })
  await client.connect(transport)
  return client
}

test('an agent works on the tickets of its person, and on no others', async () => {
  const desk = await testHelpdesk()
  const [ada, bob] = [await desk.person({ name: 'Ada' }), await desk.person()]
  const [mine, other] = [await desk.ticket(ada.id), await desk.ticket(bob.id)]
  const agent = await mcpClient(desk.app, ada.agent)

  // The endpoint is behind the app's guard, as the routes are: without a token there is not even a list.
  await expect(mcpClient(desk.app, {})).rejects.toThrow('Unauthorized')
  const { tools } = await agent.listTools()
  expect(tools.map(({ name }) => name)).toEqual([
    'search_tickets',
    'get_ticket',
    'add_comment',
    'close_ticket',
  ])
  const found = await agent.callTool({ name: 'search_tickets', arguments: {} })
  expect(found.structuredContent).toMatchObject({ items: [{ id: mine.id }] })
  const written = await agent.callTool({ name: 'add_comment', arguments: { id: mine.id, text: 'Found it' } })
  expect(written.structuredContent).toMatchObject({ author: 'Ada', text: 'Found it' })

  for (const name of ['get_ticket', 'add_comment', 'close_ticket']) {
    const args = { id: other.id, ...(name === 'add_comment' && { text: 'Mine now' }) }
    const refused = await agent.callTool({ name, arguments: args })
    expect(refused.isError, name).toBe(true)
    expect(JSON.stringify(refused.content), name).toContain(`There is no ticket ${other.id}`)
  }
  const { contents } = await agent.readResource({ uri: `helpdesk://tickets/${mine.id}` })
  expect(JSON.stringify(contents)).toContain('Found it')
  await expect(agent.readResource({ uri: `helpdesk://tickets/${other.id}` })).rejects.toThrow()
  const prompt = await agent.getPrompt({ name: 'answer_ticket', arguments: { id: String(mine.id) } })
  expect(JSON.stringify(prompt.messages)).toContain(`Read ticket ${mine.id}`)

  expect((await agent.callTool({ name: 'close_ticket', arguments: { id: mine.id } })).isError).toBeFalsy()
  await desk.app.close()
})

test('a token is shown once, makes no other, and ends when its person says so', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person()
  const html = await (await desk.form('/agent-tokens', ada.browser)).text()
  const headers = { authorization: `Bearer ${/<pre>([^<]+)<\/pre>/.exec(html)![1]}` }
  const status = async () => (await desk.app.request('/api/tickets', { headers })).status
  expect(await status()).toBe(200)
  expect((await desk.app.request('/agent-tokens', { method: 'POST', headers })).status).toBe(403)

  // The cookie of a browser is no token.
  const cookie = ada.browser.cookie.replace('helpdesk_session=', '')
  const asToken = { headers: { authorization: `Bearer ${cookie}` } }
  expect((await desk.app.request('/api/tickets', asToken)).status).toBe(401)

  await desk.form('/agent-tokens/revoke', ada.browser)
  expect(await status()).toBe(401)
  await desk.app.close()
})

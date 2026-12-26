import { strict as assert } from 'node:assert'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { type App, as, hidden } from '../../src/hidden.js'

const order = (id: number, owner: number, refunded = false) => ({
  id,
  owner,
  item: `item ${id}`,
  refunded,
  margin: 7431,
})
const seen = (id: number, refunded = false) => ({ id, item: `item ${id}`, refunded })

/** A real MCP client over the app. */
async function agent(app: App, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' })
  const fetch = async (input: string | URL, init?: RequestInit) => {
    const { pathname, search } = new URL(input)
    const { signal: _, ...rest } = init ?? {}
    return app.fetch(pathname + search, rest)
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), { fetch, requestInit: { headers } }),
  )
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args })
      const text = (result.content as { text: string }[])[0]?.text ?? ''
      return {
        error: result.isError === true,
        text,
        value: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text,
      }
    },
  }
}

export default hidden({
  level: 'hard',
  feature: 'MCP tools with the rules of the routes',
  pages: ['mcp', 'auth'],
  deps: () => ({
    users: { ana: { id: 1, support: false }, bo: { id: 2, support: false }, sam: { id: 3, support: true } },
    orders: [order(1, 1), order(2, 2), order(3, 1, true)],
  }),
  tests: {
    'the routes': async (start) => {
      const app = await start()
      assert.deepEqual((await app.get('/orders', as('ana'))).body, [seen(1), seen(3, true)])
      assert.deepEqual((await app.get('/orders?refunded=false', as('ana'))).body, [seen(1)])
      assert.deepEqual((await app.get('/orders?refunded=true', as('sam'))).body, [seen(3, true)])
      assert.equal((await app.get('/orders?refunded=maybe', as('ana'))).status, 400)
      assert.equal((await app.get('/orders/2', as('ana'))).status, 404)
      const refund = (id: number, token: string, reason = 'broken') =>
        app.send('POST', `/orders/${id}/refund`, { reason }, as(token))
      assert.equal((await refund(1, 'ana')).status, 403)
      assert.equal((await refund(1, 'sam', '')).status, 400)
      assert.deepEqual((await refund(1, 'sam')).body, seen(1, true))
      assert.equal((await app.send('DELETE', '/orders/1', undefined, as('ana'))).status, 403)
      assert.equal((await app.send('DELETE', '/orders/1', undefined, as('sam'))).status, 204)
      assert.equal((await app.get('/orders/1', as('sam'))).status, 404)
      assert.equal((await app.get('/orders')).status, 401)
    },
    'an agent sees three tools': async (start) => {
      const { client } = await agent(await start(), as('sam'))
      assert.deepEqual(client.getServerVersion()?.name, 'shop')
      const { tools } = await client.listTools()
      assert.deepEqual(tools.map(({ name }) => name).sort(), ['find_orders', 'get_order', 'refund_order'])
      assert.ok(tools.every(({ description }) => description))
      const { inputSchema } = tools.find(({ name }) => name === 'refund_order')!
      const properties = inputSchema.properties as Record<string, { description?: string }>
      assert.deepEqual(Object.keys(properties).sort(), ['id', 'reason'])
      assert.ok(properties.reason!.description)
    },
    // The mistake: the tools go around the guards, or show what the route hides.
    'an agent may do what its user may': async (start) => {
      const app = await start()
      const ana = await agent(app, as('ana'))
      const mine = await ana.call('find_orders')
      assert.ok(!mine.error)
      assert.ok(mine.text.includes('item 1') && !mine.text.includes('item 2'))
      assert.ok(!/margin|7431|owner/.test(mine.text))
      assert.deepEqual((await ana.call('get_order', { id: 1 })).value, seen(1))
      const strange = await ana.call('get_order', { id: 2 })
      assert.ok(strange.error && strange.text.includes('404'))
      const refused = await ana.call('refund_order', { id: 1, reason: 'please' })
      assert.ok(refused.error && refused.text.includes('403'))
      const sam = await agent(app, as('sam'))
      const invalid = await sam.call('refund_order', { id: 1, reason: '' })
      assert.ok(invalid.error)
      assert.deepEqual((await sam.call('refund_order', { id: 1, reason: 'broken' })).value, seen(1, true))
      const nobody = await agent(app)
      const anonymous = await nobody.call('find_orders')
      assert.ok(anonymous.error && anonymous.text.includes('401'))
    },
  },
})

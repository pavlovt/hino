import { strict as assert } from 'node:assert'
import { type App, hidden, sleep } from '../../src/hidden.js'

interface Event {
  id?: string
  symbol: string
  price: number
}

/** A client that reads the stream. `events` has what came with data; an id alone is remembered. */
async function follow(app: App, query = '', lastId?: string) {
  // Not waited for: an answer may begin with its first event.
  const client = { status: 0, type: '', ended: false, events: [] as Event[] }
  const over = new AbortController()
  const read = async () => {
    const response = await app.fetch(`/prices/events${query}`, {
      headers: { accept: 'text/event-stream', ...(lastId === undefined ? {} : { 'last-event-id': lastId }) },
    })
    client.status = response.status
    client.type = response.headers.get('content-type') ?? ''
    const reader = response.body!.getReader()
    over.signal.addEventListener('abort', () => void reader.cancel())
    let text = ''
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      text += Buffer.from(part.value).toString()
      const blocks = text.split('\n\n')
      text = blocks.pop() ?? ''
      for (const block of blocks) {
        const field = (name: string) =>
          block
            .split('\n')
            .find((line) => line.startsWith(`${name}:`))
            ?.slice(name.length + 1)
            .trim()
        const data = field('data')
        if (data) client.events.push({ ...JSON.parse(data), id: field('id') })
      }
    }
  }
  const done = read()
    .catch(() => {})
    .then(() => {
      client.ended = true
    })
  await sleep(150)
  return Object.assign(client, {
    done,
    stop: () => over.abort(),
    async until(count: number) {
      for (let n = 0; n < 100 && client.events.length < count; n++) await sleep(20)
      await sleep(50) // for one too many
      return client.events.map(({ symbol, price }) => `${symbol} ${price}`)
    },
  })
}
const set = (app: App, symbol: string, price: unknown) => app.send('POST', '/prices', { symbol, price })

export default hidden({
  level: 'medium',
  feature: 'server-sent events that resume',
  pages: ['streaming'],
  tests: {
    'the newest prices': async (start) => {
      const app = await start()
      assert.equal((await set(app, 'ABC', 1)).status, 204)
      await set(app, 'ABC', 2)
      await set(app, 'XYZ', 5)
      assert.deepEqual((await app.get('/prices')).body.prices, { ABC: 2, XYZ: 5 })
      for (const [symbol, price] of [
        ['abc', 1],
        ['ABC', 0],
        ['ABC', 'x'],
      ] as const) {
        assert.equal((await set(app, symbol, price)).status, 400)
      }
    },
    'a stream has the changes from now on': async (start) => {
      const app = await start()
      await set(app, 'ABC', 1)
      const all = await follow(app)
      const one = await follow(app, '?symbol=XYZ')
      await set(app, 'ABC', 2)
      await set(app, 'XYZ', 3)
      assert.deepEqual(await all.until(2), ['ABC 2', 'XYZ 3'])
      assert.equal(all.status, 200)
      assert.match(all.type, /^text\/event-stream/)
      assert.deepEqual(await one.until(1), ['XYZ 3'])
      assert.ok(all.events.every(({ id }) => id))
      all.stop()
      one.stop()
    },
    'after a lost connection nothing is missing and nothing comes twice': async (start) => {
      const app = await start()
      const first = await follow(app)
      await set(app, 'ABC', 1)
      await set(app, 'ABC', 2)
      await first.until(2)
      first.stop()
      await set(app, 'ABC', 3)
      await set(app, 'XYZ', 4)
      const again = await follow(app, '', first.events[0]!.id)
      assert.deepEqual(await again.until(3), ['ABC 2', 'ABC 3', 'XYZ 4'])
      await set(app, 'ABC', 5)
      assert.deepEqual(await again.until(4), ['ABC 2', 'ABC 3', 'XYZ 4', 'ABC 5'])
      again.stop()
    },
    'the id of the state goes on after the state': async (start) => {
      const app = await start()
      await set(app, 'ABC', 1)
      const { lastId } = (await app.get('/prices')).body
      await set(app, 'ABC', 2)
      const stream = await follow(app, '', String(lastId))
      assert.deepEqual(await stream.until(1), ['ABC 2'])
      stream.stop()
    },
    'what is no longer kept is gone': async (start) => {
      const app = await start()
      const stream = await follow(app)
      await set(app, 'ABC', 1)
      await stream.until(1)
      stream.stop()
      for (let price = 2; price <= 110; price++) await set(app, 'ABC', price)
      assert.equal((await app.get('/prices/events', { 'last-event-id': stream.events[0]!.id! })).status, 410)
      assert.equal((await app.get('/prices/events', { 'last-event-id': 'nonsense' })).status, 410)
    },
    'closing the app ends the streams': async (start) => {
      const app = await start()
      const stream = await follow(app)
      const began = Date.now()
      await app.close()
      assert.ok(Date.now() - began < 5_000)
      await Promise.race([stream.done, sleep(1_000)])
      assert.ok(stream.ended)
    },
  },
})

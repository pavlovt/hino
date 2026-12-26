// The example of examples/cloudflare on workerd, with its own wrangler.jsonc.
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import './harness.js'

const root = fileURLToPath(new URL('../../examples/cloudflare', import.meta.url))

let server: Awaited<ReturnType<typeof start>>
let url: URL

async function start() {
  const { createTestHarness } = await import('wrangler')
  return createTestHarness({ root, workers: [{ configPath: 'wrangler.jsonc' }] })
}

beforeAll(async () => {
  server = await start()
  url = (await server.listen()).url
}, 60_000)
afterAll(() => server?.close())

const list = () => fetch(new URL('/notices', url)).then((response) => response.json())
const post = (text: string) =>
  fetch(new URL('/notices', url), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  })

it('a notice goes through the queue to the board and to an open socket', async () => {
  const socket = new WebSocket(`ws://${url.host}/notices/live`)
  const events: Array<{ event: string; data: any }> = []
  socket.onmessage = ({ data }) => events.push(JSON.parse(String(data)))
  const got = (event: string) =>
    vi.waitFor(() => expect(events.map((message) => message.event)).toContain(event), { timeout: 10_000 })
  await got('board')

  expect((await post('Lunch at noon')).status).toBe(202)
  await got('pinned')
  expect(await list()).toEqual({
    title: 'Notices',
    notices: [{ id: expect.any(String), text: 'Lunch at noon' }],
  })

  await server.getWorker('hino-notice-board').scheduled({ cron: '0 * * * *', scheduledTime: new Date() })
  await got('summary')
  expect(events.at(-1)).toEqual({ event: 'summary', data: { count: 1 } })
  socket.close()
})

it('the sixth notice of a minute is refused, by a count in a Durable Object', async () => {
  const statuses: number[] = []
  for (let i = 0; i < 6; i++) statuses.push((await post(`number ${i}`)).status)
  // One was posted above, and may have left the window.
  expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0)
})

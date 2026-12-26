import { signedInAs } from 'hinojs/auth'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, Writer } from './app.js'

// The tests are signed in as one user, unless they say otherwise.
const ada = signedInAs('ada')

test('each yielded value arrives as one event', async () => {
  const app = await createTestApp({ ...options, overrides: [ada] })

  const response = await app.request('/drafts/1/summary', { method: 'POST' })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/event-stream')

  // Reading the body to its end waits for the stream to finish.
  // The first thing is the ping, a comment: a client gets no event for it.
  const [ping, ...events] = (await response.text()).trim().split('\n\n')
  expect(ping).toBe(':')
  expect(events.slice(0, 2)).toEqual(['data: {"word":"Hino"}', 'data: {"word":"is"}'])
  expect(events).toHaveLength(7)
})

test('named events carry their name and id', async () => {
  const app = await createTestApp({ ...options, overrides: [ada] })
  const text = await (await app.request('/drafts/progress')).text()
  expect(text).toContain('event: progress\ndata: {"percent":50}\nid: 50\n\n')
  expect(text.endsWith('event: done\ndata: {"ok":true}\n\n')).toBe(true)
})

test('an error before the first event is an ordinary HTTP error', async () => {
  const app = await createTestApp({ ...options, overrides: [ada] })
  const response = await app.request('/drafts/9/summary', { method: 'POST' })
  expect(response.status).toBe(404)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
})

test('a client that stops reading stops the work', async () => {
  const app = await createTestApp({ ...options, overrides: [ada] })
  const response = await app.request('/drafts/1/summary', { method: 'POST' })

  const reader = response.body!.getReader()
  await reader.read() // the ping
  await reader.read() // the first word
  await reader.cancel()

  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(app.get(Writer).stoppedEarly).toBe(1)
})

test('a client that reconnects gets what it missed', async () => {
  const app = await createTestApp({ ...options, overrides: [ada] })
  const { lastId } = (await (await app.request('/drafts/changes')).json()) as { lastId: string }
  const written = await app.request('/drafts/1', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'A new text' }),
  })
  expect(written.status).toBe(204)

  const feed = await app.request('/drafts/changes/events', { headers: { 'last-event-id': lastId } })
  const reader = feed.body!.getReader()
  let text = ''
  while (!text.includes('draftId')) text += new TextDecoder().decode((await reader.read()).value)
  expect(text).toContain('data: {"draftId":1}')
  await reader.cancel()

  const gone = await app.request('/drafts/changes/events', { headers: { 'last-event-id': 'unknown' } })
  expect(gone.status).toBe(410)
})

test('the draft of somebody else is not found', async () => {
  const app = await createTestApp(options)
  const response = await app.request('/drafts/1/summary', {
    method: 'POST',
    headers: { authorization: 'Bearer token-of-bob' },
  })
  expect(response.status).toBe(404)
})

test('what one user writes does not show in the ids of another', async () => {
  const app = await createTestApp(options)
  const lastId = async (token: string) => {
    const response = await app.request('/drafts/changes', { headers: { authorization: `Bearer ${token}` } })
    return ((await response.json()) as { lastId: string }).lastId
  }
  const before = await lastId('token-of-bob')
  const adas = await lastId('token-of-ada')
  app.get(Writer).write(1, 'ada', 'A new text')
  expect(await lastId('token-of-bob')).toBe(before)
  expect(await lastId('token-of-ada')).not.toBe(adas)
})

test('a feed that all share', async () => {
  const app = await createTestApp(options)
  const { releases } = app.get(Writer)
  const { lastId } = releases
  releases.add({ version: '2.0' })
  const feed = await app.request('/drafts/releases/events', { headers: { 'last-event-id': lastId } })
  const reader = feed.body!.getReader()
  let text = ''
  while (!text.includes('data:')) text += new TextDecoder().decode((await reader.read()).value)
  expect(text).toContain('data: {"version":"2.0"}')
  await reader.cancel()
})

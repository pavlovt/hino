import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, Writer } from './app.js'

test('each yielded value arrives as one event', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/drafts/1/summary', { method: 'POST' })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/event-stream')

  // Reading the body to its end waits for the stream to finish.
  const events = (await response.text()).trim().split('\n\n')
  expect(events.slice(0, 2)).toEqual(['data: {"word":"Hino"}', 'data: {"word":"is"}'])
  expect(events).toHaveLength(7)
})

test('named events carry their name and id', async () => {
  const app = await createTestApp(options)
  const text = await (await app.request('/drafts/progress')).text()
  expect(text).toContain('event: progress\ndata: {"percent":50}\nid: 50\n\n')
  expect(text.endsWith('event: done\ndata: {"ok":true}\n\n')).toBe(true)
})

test('an error before the first event is an ordinary HTTP error', async () => {
  const app = await createTestApp(options)
  const response = await app.request('/drafts/9/summary', { method: 'POST' })
  expect(response.status).toBe(404)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
})

test('a client that stops reading stops the work', async () => {
  const app = await createTestApp(options)
  const response = await app.request('/drafts/1/summary', { method: 'POST' })

  const reader = response.body!.getReader()
  await reader.read()
  await reader.cancel()

  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(app.get(Writer).stoppedEarly).toBe(1)
})

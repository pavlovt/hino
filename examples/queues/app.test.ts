import { events } from 'hinojs/events'
import { memoryQueue, QueuePayloadError, Queues, queues } from 'hinojs/queue'
import { rateLimit } from 'hinojs/rate-limit'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Alerts, Emails, options, Smtp } from './app.js'

// A test keeps the adapter, so that it can wait until every job has run.
async function build() {
  const adapter = memoryQueue()
  const app = await createTestApp({
    ...options,
    plugins: [events(), queues({ adapter }), rateLimit({ limit: 100, window: 60_000 })],
  })
  return { app, adapter, smtp: app.get(Smtp) }
}

const invite = (email: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email }),
})

test('the request answers at once and the consumer runs the job', async () => {
  const { app, adapter, smtp } = await build()

  const response = await app.request('/invites', invite('ada@example.com'))
  expect(response.status).toBe(202)

  await adapter.idle()
  expect(smtp.delivered).toEqual(['invite (attempt 1) to ada@example.com'])
  await app.close()
})

test('a failed attempt is tried again, and an unrecoverable job is not', async () => {
  const { app, adapter, smtp } = await build()
  smtp.failuresLeft = 2

  await app.request('/invites', invite('bob@example.com'))
  await app.request('/invites', invite('eve@blocked.example'))
  await adapter.idle()

  expect(smtp.delivered).toEqual(['invite (attempt 3) to bob@example.com'])
  expect(adapter.failed.map((job) => job.payload)).toEqual([
    { to: 'eve@blocked.example', template: 'invite' },
  ])
  await app.close()
})

test('a job that cannot succeed is reported, and a bad payload is not added', async () => {
  const { app, adapter } = await build()
  await app.request('/invites', invite('ada@blocked.example'))
  await adapter.idle()
  expect(app.get(Alerts).failed).toEqual([expect.stringContaining('emails job')])

  // The producer is told: that is where the bug is.
  const added = app.get(Queues).add(Emails, { to: 'not an address', template: 'invite' })
  await expect(added).rejects.toThrow(QueuePayloadError)
})

test('one address cannot make the app send mail without end', async () => {
  const { app } = await build()
  const statuses = []
  for (let i = 0; i < 6; i++) statuses.push((await app.request('/invites', invite('ada@example.com'))).status)
  expect(statuses).toEqual([202, 202, 202, 202, 202, 429])
})

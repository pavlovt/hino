import { memoryQueue, queues } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, Smtp } from './app.js'

// A test keeps the adapter, so that it can wait until every job has run.
async function build() {
  const adapter = memoryQueue()
  const app = await createTestApp({ ...options, plugins: [queues({ adapter })] })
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

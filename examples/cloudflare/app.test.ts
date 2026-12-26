import { readFileSync } from 'node:fs'
import { memoryStore as cacheStore } from 'hinojs/cache'
import { cronTriggers } from 'hinojs/cloudflare'
import { memoryStore as lockStore } from 'hinojs/lock'
import { memoryStore as limitStore } from 'hinojs/rate-limit'
import { Scheduler } from 'hinojs/schedule'
import { connect } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { buildApp } from './app.js'

// The app on Node, with fakes for the bindings and stores in memory. How it runs on workerd, with
// the real queue and Durable Objects, is in test/cloudflare/example.workers.ts of the repository.
function fakes() {
  const sent: unknown[] = []
  const env = {
    BOARD_TITLE: 'Notices',
    NOTICES: { send: async (body: unknown) => void sent.push(body) },
  } as unknown as Cloudflare.Env
  const stores = { cache: cacheStore(), locks: lockStore(), rateLimit: limitStore() }
  return { env, stores, sent }
}

const post = (text: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text }),
})

test('a notice goes into the queue, five a minute', async () => {
  const { env, stores, sent } = fakes()
  const app = await buildApp(env, stores)

  for (let i = 0; i < 5; i++) expect((await app.request('/notices', post('hello'))).status).toBe(202)
  expect((await app.request('/notices', post('once more'))).status).toBe(429)

  expect(sent).toHaveLength(5)
  expect(sent[0]).toMatchObject({ queue: 'notices', payload: { text: 'hello' } })
  await app.close()
})

test('the job of the hour tells the open sockets', async () => {
  const { env, stores } = fakes()
  const app = await buildApp(env, stores)
  const socket = await connect(app, '/notices/live')
  await socket.next('board')

  await app.get(Scheduler).run('summary')

  expect(await socket.next('summary')).toMatchObject({ data: { count: 0 } })
  await app.close()
})

test('wrangler.jsonc has the Cron Triggers of the app', async () => {
  const { env, stores } = fakes()
  const file = readFileSync(new URL('wrangler.jsonc', import.meta.url), 'utf8')
  const config = JSON.parse(file.replace(/^\s*\/\/.*$/gm, ''))
  const app = await buildApp(env, stores)

  expect(config.triggers.crons.toSorted()).toEqual(cronTriggers(app))
  await app.close()
})

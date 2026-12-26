import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { memoryDatabase } from 'hinojs/drizzle'
import { memoryQueue, queues } from 'hinojs/queue'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { Counter, options, workerOptions } from './app.js'
import { readEnvironment } from './config.js'
import { Database } from './database.js'

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))
const database = () => memoryDatabase(Database, { migrations: file('./migrations') })

const post = (text: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text }),
})

// PGlite and the queue in memory belong to one process, so here the two apps are one: the routes of
// the server with the consumer of the worker.
test('a text is stored by a request and counted by a job', async () => {
  const adapter = memoryQueue()
  const app = await createTestApp({
    ...options,
    providers: [Database, Counter],
    plugins: [queues({ adapter })],
    overrides: [await database()],
  })

  const added = await app.request('/texts', post('one two  three'))
  expect(added.status).toBe(202)
  const { id } = (await added.json()) as { id: string }
  await adapter.idle()

  const counted = await app.request(`/texts/${id}`)
  expect(await counted.json()).toEqual({ id, words: 3 })
})

const statuses = async (app: Awaited<ReturnType<typeof createTestApp>>) => [
  (await app.request('/health/live')).status,
  (await app.request('/health/ready')).status,
]

test('server and worker answer both probes, and are not ready once they shut down', async () => {
  for (const part of [options, workerOptions]) {
    const app = await createTestApp({ ...part, plugins: [queues()], overrides: [await database()] })
    expect(await statuses(app)).toEqual([200, 200])
    app.beginShutdown()
    expect(await statuses(app)).toEqual([200, 503])
  }
})

test('the worker has no routes but the probes', async () => {
  const app = await createTestApp({ ...workerOptions, plugins: [queues()], overrides: [await database()] })
  expect((await app.request('/texts', post('one'))).status).toBe(404)
})

test('a variable that is missing stops the start, and is named', () => {
  vi.stubEnv('DATABASE_URL', undefined)
  vi.stubEnv('REDIS_URL', undefined)
  expect(() => readEnvironment()).toThrow(/DATABASE_URL.*\n.*REDIS_URL/)
  vi.unstubAllEnvs()
})

// The two are in different files, and only a kill in the middle of a request would show that they
// no longer fit.
test('the grace period of each manifest is longer than the shutdown of its process', () => {
  const number = (text: string, pattern: RegExp) => Number(pattern.exec(text)?.[1]?.replace('_', '') ?? 0)
  for (const [code, manifest] of [
    ['main.ts', 'web.yaml'],
    ['worker.ts', 'worker.yaml'],
  ]) {
    const source = readFileSync(file(`./${code}`), 'utf8')
    const shutdown =
      number(source, /shutdownDelay: ([\d_]+)/) +
      number(source, /shutdownTimeout: ([\d_]+)/) +
      number(source, /closeTimeout: ([\d_]+)/)
    const grace = number(readFileSync(file(`./k8s/${manifest}`), 'utf8'), /GracePeriodSeconds: (\d+)/)
    const telemetry = 10_000 // docs/opentelemetry.md, "The end"
    expect(shutdown).toBeGreaterThan(0)
    expect(grace * 1000).toBeGreaterThanOrEqual(shutdown + telemetry)
  }
})

test('every manifest starts the same version of the image', () => {
  const images = readdirSync(file('./k8s')).flatMap((name) =>
    [...readFileSync(file(`./k8s/${name}`), 'utf8').matchAll(/image: (texts:\S+)/g)].map(
      ([, image]) => image,
    ),
  )
  expect(images).toHaveLength(3)
  expect(new Set(images).size).toBe(1)
})

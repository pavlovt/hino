// hinojs/outbox with BullMQ on a real Redis; the database is PGlite.
// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
import { randomUUID } from 'node:crypto'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { inspect } from 'node:util'
import { PGlite } from '@electric-sql/pglite'
import { trace } from '@opentelemetry/api'
import { Queue } from 'bullmq'
import { drizzle } from 'drizzle-orm/pglite'
import { Redis } from 'ioredis'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createEvent, EventBus, events, redisTransport } from '../../src/events/index.js'
import { type App, ConsoleLogger, createApp, Injectable } from '../../src/index.js'
import { otel } from '../../src/otel/index.js'
import { Outbox, outbox } from '../../src/outbox/index.js'
import { bullmq } from '../../src/queue/bullmq.js'
import { Consume, createQueue, type JobContext, Queues, queues } from '../../src/queue/index.js'
import { idOf, parentOf, startSdk } from '../otel/sdk.js'
import { createTables, outboxMessages, relations } from '../outbox/fixture.js'

const url = process.env.REDIS_URL
const { hostname, port } = new URL(url ?? 'redis://127.0.0.1:6379')
const redisPort = Number(port || 6379)

let client: PGlite
const { Database } = defineDatabase(relations, () => drizzle({ client, relations }), { close: () => {} })

/** The way to Redis, which a test can cut. */
async function way() {
  const sockets = new Set<Socket>()
  let server: Server | undefined
  let at = 0
  const open = async () => {
    server = createServer((socket) => {
      const redis = connect(redisPort, hostname)
      for (const [one, other] of [
        [socket, redis],
        [redis, socket],
      ] as const) {
        sockets.add(one)
        one.pipe(other)
        one.on('error', () => {})
        one.on('close', () => {
          sockets.delete(one)
          other.destroy()
        })
      }
    })
    await new Promise<void>((resolve) => server!.listen(at, '127.0.0.1', resolve))
    at = (server.address() as { port: number }).port
  }
  const cut = async () => {
    const closed = new Promise((resolve) => server?.close(resolve))
    for (const socket of sockets) socket.destroy()
    await closed
  }
  await open()
  return { port: at, open, cut }
}

describe.skipIf(!url)('hinojs/outbox with Redis', () => {
  let apps: App[] = []
  let name: string
  const rows = async () => (await client.query('select * from outbox_messages order by id')).rows

  beforeEach(async () => {
    name = `hino-test-outbox-${randomUUID()}`
    client = new PGlite()
    await client.exec(createTables)
  }, 60_000)
  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()))
    apps = []
    await client.close()
  })

  test('the id is that of the BullMQ job, so a repeat is dropped while the job is kept; the trace goes on', async () => {
    const connection = { host: hostname, port: redisPort }
    const Mails = createQueue<{ sku: string }>(name)
    const seen: unknown[] = []
    @Injectable()
    class Mailer {
      @Consume(Mails)
      send(mail: { sku: string }, job: JobContext) {
        seen.push([mail, job.id])
      }
    }
    const sdk = startSdk()
    const plugins = () => [
      otel(),
      queues({ adapter: bullmq({ connection, prefix: 'hino-test' }) }),
      outbox({ database: Database, table: outboxMessages }),
    ]
    const web = await createApp({ logger: false, providers: [Database], plugins: plugins() })
    apps.push(web)
    const id = await trace.getTracer('test').startActiveSpan('request', async (span) => {
      const job = await web.get(Database).transaction(() => web.get(Outbox).add(Mails, { sku: 'tea' }))
      span.end()
      return job.id
    })
    await web.get(Outbox).flush()
    expect(await rows()).toEqual([])
    // As after a crash between the sending and the delete.
    await client.query(
      `insert into outbox_messages (message_id, kind, name, payload, options)
       values ($1, 'job', $2, '{"sku":"tea"}', '{"attempts":1,"backoff":1000}')`,
      [id, name],
    )
    await web.get(Outbox).flush()
    expect(await rows()).toEqual([])
    const raw = new Queue(name, { connection, prefix: 'hino-test' })
    expect((await raw.getJobs()).map((job) => [job.id, job.data])).toEqual([[id, { sku: 'tea' }]])

    apps.push(await createApp({ logger: false, providers: [Database, Mailer], plugins: plugins() }))
    await expect.poll(() => seen, { timeout: 10_000 }).toEqual([[{ sku: 'tea' }, id]])
    await expect.poll(() => sdk.spans().some((span) => span.name === `process ${name}`)).toBe(true)
    const send = sdk.span(`send ${name}`)
    expect(parentOf(send)).toBe(idOf(sdk.span('request')))
    expect(parentOf(sdk.span(`process ${name}`))).toBe(idOf(send))
    await raw.obliterate({ force: true })
    await raw.close()
    await sdk.stop()
  }, 30_000)

  test('while Redis is away the commit works and the job is kept; it is sent when Redis is back', async () => {
    const redis = await way()
    const Mails = createQueue<{ n: number }>(name)
    const seen: number[] = []
    @Injectable()
    class Mailer {
      @Consume(Mails)
      send(mail: { n: number }) {
        seen.push(mail.n)
      }
    }
    const app = await createApp({
      logger: false,
      providers: [Database, Mailer],
      plugins: [
        queues({
          adapter: bullmq({ connection: { host: '127.0.0.1', port: redis.port }, prefix: 'hino-test' }),
        }),
        outbox({ database: Database, table: outboxMessages }),
      ],
    })
    apps.push(app)
    const send = (n: number) => app.get(Database).transaction(() => app.get(Outbox).add(Mails, { n }))
    await send(1)
    await expect.poll(() => seen, { timeout: 10_000 }).toEqual([1])

    await redis.cut()
    await send(2)
    await send(3)
    // Longer than a look at the table: it must not be given to BullMQ a second time.
    await new Promise((resolve) => setTimeout(resolve, 6_000))
    expect(await rows()).toHaveLength(2)

    await redis.open()
    await expect.poll(() => seen.length, { timeout: 25_000 }).toBeGreaterThanOrEqual(3)
    await expect.poll(rows, { timeout: 10_000 }).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(seen).toEqual([1, 2, 3])
    await app.close()
    await redis.cut()
  }, 60_000)

  test('a broadcast is published again until Redis takes it', async () => {
    const Changed = createEvent<{ sku: string }>('price.changed')
    const redis = new Redis(url!)
    const other = new Redis(url!)
    let refuse = true
    const channel = name
    const flaky = {
      publish: (to: string, message: string) =>
        refuse ? Promise.reject(new Error('READONLY')) : redis.publish(to, message),
      duplicate: () => redis.duplicate() as never,
    }
    const build = (client_: Pick<Redis, 'publish'> & { duplicate(): never }) =>
      createApp({
        logger: false,
        providers: [Database],
        plugins: [
          events({ transport: redisTransport(client_ as never, { channel }) }),
          outbox({ database: Database, table: outboxMessages }),
        ],
      })
    const here = await build(flaky as never)
    const there = await build(other as never)
    apps.push(here, there)
    const heard: unknown[] = []
    here.get(EventBus).on(Changed, (_, message) => heard.push(['here', message?.id]))
    there.get(EventBus).on(Changed, (_, message) => heard.push(['there', message?.id]))
    await here.get(Database).transaction(() => here.get(Outbox).broadcast(Changed, { sku: 'tea' }))
    await here.get(Outbox).flush()
    const [row] = (await rows()) as Array<{ message_id: string }>
    expect(heard).toEqual([])
    refuse = false
    await client.query('update outbox_messages set due_at = now()')
    await here.get(Outbox).flush()
    await expect.poll(() => heard.length).toBe(2)
    expect(heard.sort()).toEqual([
      ['here', row!.message_id],
      ['there', row!.message_id],
    ])
    await Promise.all(apps.map((app) => app.close()))
    redis.disconnect()
    other.disconnect()
  }, 30_000)

  test('an error of Redis is logged without the job, by the outbox and by the console logger', async () => {
    const mails = createQueue<{ sku: string }>(name)
    const redis = new Redis(url!)
    // Redis refuses the command that adds the job, and ioredis puts that command into its error.
    await redis.set(`bull:${name}:meta`, 'not a hash')
    const written: string[] = []
    const console_ = vi.spyOn(console, 'error').mockImplementation((line: string) => void written.push(line))
    const app = await createApp({
      logger: new ConsoleLogger(),
      providers: [Database],
      plugins: [
        queues({ adapter: bullmq({ connection: { host: hostname, port: redisPort } }) }),
        outbox({ database: Database, table: outboxMessages }),
      ],
    })
    apps.push(app)
    await app.get(Database).transaction(() => app.get(Outbox).add(mails, { sku: 'secret' }))
    await app.get(Outbox).flush()
    const direct = await app
      .get(Queues)
      .add(mails, { sku: 'secret' })
      .catch((error: unknown) => error)
    app.logger.error('Mine', { error: direct })
    console_.mockRestore()
    await redis.del(`bull:${name}:meta`)
    await redis.quit()
    expect(inspect(direct, { depth: 9 })).toContain('secret')
    const own = written.find((line) => line.includes('could not be sent'))!
    expect(JSON.parse(own).error.message).toContain('WRONGTYPE')
    expect(JSON.parse(written.at(-1)!)).toMatchObject({ message: 'Mine', error: { command: 'evalsha' } })
    expect(written.join('\n')).not.toContain('secret')
  })

  test('the check of a job id says what BullMQ does', async () => {
    const adapter = bullmq({ connection: { host: hostname, port: redisPort } })
    const queue = new Queue(name, { connection: { host: hostname, port: redisPort } })
    for (const id of ['42', '-1', '0', '042', '4.2', '1e3', 'order-42', 'order:42', 'a:b:c', 'a:b:c:d']) {
      const refused = await queue.add('x', 1, { jobId: id }).then(
        () => false,
        () => true,
      )
      const check = () => adapter.check!(name, id)
      if (refused) expect(check, id).toThrow()
      else expect(check, id).not.toThrow()
    }
    expect(() => new Queue('a:b', { connection: { host: hostname, port: redisPort } })).toThrow()
    expect(() => adapter.check!('a:b', undefined)).toThrow()
    await queue.obliterate({ force: true })
    await queue.close()
  })
})

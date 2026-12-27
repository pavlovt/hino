// The open items of finished milestones: what the second audit left and PLAN.md listed.
import { PGlite } from '@electric-sql/pglite'
import { defineRelations } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { createClient } from '../src/client/index.js'
import { databaseErrors, defineDatabase, InvalidCursorError } from '../src/drizzle/index.js'
import {
  type App,
  ConflictException,
  Controller,
  createApp,
  Get,
  Injectable,
  SilentLogger,
  Sse,
} from '../src/index.js'
import { createQueue, Queues } from '../src/queue/index.js'
import { Cron, type ScheduleAdapter, schedule } from '../src/schedule/index.js'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

describe('an error that nothing writes', () => {
  test('is not prepared for the log', async () => {
    let read = 0
    @Controller()
    class Broken {
      @Get('broken')
      broken() {
        const error = new Error('boom')
        // The cleaning for the log looks at every field, and so calls this.
        Object.defineProperty(error, 'detail', { enumerable: true, get: () => ++read })
        throw error
      }
    }
    const silent = await createApp({ controllers: [Broken], logger: false })
    expect((await silent.request('/broken')).status).toBe(500)
    expect(read).toBe(0)

    const lines: string[] = []
    const four = { debug() {}, info() {}, warn() {}, error: (message: string) => lines.push(message) }
    const off = await createApp({ controllers: [Broken], logger: { ...four, isLevelEnabled: () => false } })
    expect((await off.request('/broken')).status).toBe(500)
    expect([lines, read]).toEqual([[], 0])

    // A logger with the four methods alone gets every line, as before.
    const plain = await createApp({ controllers: [Broken], logger: four })
    expect((await plain.request('/broken')).status).toBe(500)
    expect(lines).toEqual(['Unhandled error'])
  })

  test('a silent logger with a method of its own writes that level', () => {
    class Errors extends SilentLogger {
      override error() {}
    }
    expect(new SilentLogger().isLevelEnabled('error')).toBe(false)
    expect(new Errors().isLevelEnabled('error')).toBe(true)
    expect(new Errors().isLevelEnabled('warn')).toBe(false)
  })
})

describe('a stream that has no first event when the app closes', () => {
  test('is waited for as long as the grace period, and what comes later is not sent', async () => {
    let open!: () => void
    const held = new Promise<void>((resolve) => {
      open = resolve
    })
    const seen: string[] = []
    @Controller()
    class Deaf {
      @Sse()
      @Get('deaf')
      async *deaf() {
        try {
          await held
          yield 'one'
          seen.push('second')
          yield 'two'
        } finally {
          seen.push('released')
        }
      }
    }
    const app = await createApp({ controllers: [Deaf], logger: false, streamGrace: 50 })
    const pending = Promise.resolve(app.request('/deaf'))
    await tick(20)
    const started = Date.now()
    await app.close()
    expect(Date.now() - started).toBeGreaterThanOrEqual(40)
    open()
    await (await pending).text()
    await tick(10)
    expect(seen).toEqual(['released'])
  })

  test('ends the stream of a handler that returns after the close', async () => {
    let open!: () => void
    const held = new Promise<void>((resolve) => {
      open = resolve
    })
    const seen: string[] = []
    async function* events() {
      try {
        yield 'one'
        seen.push('second')
        yield 'two'
      } finally {
        seen.push('released')
      }
    }
    @Controller()
    class Late {
      @Sse()
      @Get('late')
      async late() {
        await held
        return events()
      }
    }
    const app = await createApp({ controllers: [Late], logger: false, streamGrace: 50 })
    const pending = Promise.resolve(app.request('/late'))
    await tick(20)
    await app.close()
    open()
    await (await pending).text()
    await tick(10)
    expect(seen).toEqual(['released'])
  })

  test('sends it when it comes within the grace period', async () => {
    @Controller()
    class Slow {
      @Sse()
      @Get('slow')
      async *slow() {
        await tick(60)
        yield 'late'
      }
    }
    const app = await createApp({ controllers: [Slow], logger: false, streamGrace: 5_000 })
    const pending = Promise.resolve(app.request('/slow'))
    await tick(20)
    const closed = app.close()
    expect(await (await pending).text()).toBe('data: "late"\n\n')
    await closed
  })
})

describe('repositories', () => {
  const items = pg.pgTable('items', {
    id: pg.integer().primaryKey(),
    small: pg.smallint().notNull(),
    big: pg.bigint({ mode: 'bigint' }).notNull(),
    day: pg.date().notNull(),
    at: pg.timestamp().notNull(),
  })
  const loose = pg.pgTable('loose', { name: pg.text().notNull() })
  const relations = defineRelations({ items, loose })
  let client: PGlite
  const { Database, Repository } = defineDatabase(relations, () => drizzle({ client, relations }))

  @Injectable()
  class Items extends Repository('items') {}
  @Injectable()
  class Loose extends Repository('loose') {}

  let app: App
  beforeAll(async () => {
    client = new PGlite()
    await client.exec(`create table items (id integer primary key, small smallint not null,
        big bigint not null, day date not null, at timestamp not null);
      create table loose (name text not null);
      insert into items values (1, 1, 1, '2024-01-01', '2024-01-01 10:00:00'),
        (2, 2, 2, '2024-02-29', '2024-02-29 10:00:00'), (3, 3, 3, '2024-03-01', '2024-03-01 24:00:00')`)
    app = await createApp({ providers: [Database, Items, Loose], logger: false })
  }, 60_000)
  afterAll(() => app.close())

  const made = (...values: unknown[]) => Buffer.from(JSON.stringify(values)).toString('base64url')

  test.each([
    ['small', 40_000],
    ['big', { $bigint: '9'.repeat(30) }],
    ['day', '9999-99-99'],
    ['day', '2023-02-29'],
    ['at', '9999-99-99 99:99:99'],
  ] as const)('a cursor for %s with %j is an InvalidCursorError', async (orderBy, value) => {
    const page = app.get(Items).paginate({ orderBy, limit: 1, cursor: made(value, 1) })
    await expect(page).rejects.toThrow(InvalidCursorError)
  })

  test('signed cursors go through the pages, and no other is taken', async () => {
    const repository = app.get(Items)
    const options = { orderBy: 'day', limit: 1, secret: 'a secret of the test' } as const
    const first = await repository.paginate(options)
    const second = await repository.paginate({ ...options, cursor: first.nextCursor ?? '' })
    expect(second.items).toMatchObject([{ id: 2 }])

    const [payload] = (first.nextCursor ?? '').split('.')
    for (const cursor of [payload, `${payload}.AAAA`, made('2024-01-01', 2), `x${first.nextCursor}`]) {
      await expect(repository.paginate({ ...options, cursor })).rejects.toThrow(InvalidCursorError)
    }
    // Neither with another secret nor for another order.
    const cursor = first.nextCursor ?? ''
    await expect(repository.paginate({ ...options, secret: 'other', cursor })).rejects.toThrow(
      InvalidCursorError,
    )
    await expect(repository.paginate({ ...options, orderBy: 'at', cursor })).rejects.toThrow(
      InvalidCursorError,
    )
  })

  test('a secret that is not there is an error, not an unsigned cursor', async () => {
    for (const secret of [undefined, '']) {
      await expect(app.get(Items).paginate({ limit: 1, secret })).rejects.toThrow(/`secret` is empty/)
    }
  })

  test('upsert() says which target it cannot use', async () => {
    const values = { id: 1, small: 1, big: 1n, day: '2024-01-01', at: new Date() }
    await expect(app.get(Items).upsert(values, { target: 'nope' as never })).rejects.toThrow(
      /items has no column nope/,
    )
    await expect(app.get(Loose).upsert({ name: 'a' })).rejects.toThrow(/has no primary key\. Give `target`/)
  })

  test('databaseErrors() makes a 409 of an exclusion violation', () => {
    const violation = (constraint: string) =>
      databaseErrors({ no_overlap: 'Taken' })(
        Object.assign(new Error('excluded'), { code: '23P01', constraint }),
        undefined as never,
      )
    expect(violation('no_overlap')).toMatchObject({ status: 409, message: 'Taken' })
    expect(violation('constructor')).toBeInstanceOf(ConflictException)
  })
})

describe('schedule', () => {
  test('a cron expression that cannot be read stops the boot before the bootstrap hooks', async () => {
    let booted = false
    @Injectable()
    class Jobs {
      @Cron('every morning')
      run() {}
      onApplicationBootstrap() {
        booted = true
      }
    }
    await expect(createApp({ plugins: [schedule()], providers: [Jobs], logger: false })).rejects.toThrow(
      /hino: the scheduled job Jobs\.run has the cron expression 'every morning'/,
    )
    expect(booted).toBe(false)
  })

  test('lockTtl is what the lock is taken for', async () => {
    let run: (at?: Date) => void = () => {}
    const adapter: ScheduleAdapter = {
      cron: (_expression, _options, onTick) => {
        run = onTick
        return () => {}
      },
      interval: () => () => {},
      timeout: () => () => {},
    }
    const ttls: number[] = []
    const lock = {
      acquire: (_name: string, ttl: number) => {
        ttls.push(ttl)
        return true
      },
    }
    @Injectable()
    class Jobs {
      @Cron('0 3 * * *', { lock: true })
      report() {}
    }
    const app = await createApp({
      plugins: [schedule({ adapter, lock, lockTtl: 900_000 })],
      providers: [Jobs],
      logger: false,
    })
    run(new Date())
    await vi.waitFor(() => expect(ttls).toEqual([900_000]))
    await app.close()
  })

  test('lock times that cannot work are refused', () => {
    expect(() => schedule({ lockTtl: 600_000 })).toThrow(/`?lockTtl.*from 660000/)
    expect(() => schedule({ lockWait: 0 })).toThrow(/lockWait/)
  })
})

describe('the numbers of a queue', () => {
  test('are checked in createQueue() and add()', async () => {
    expect(() => createQueue('mails', undefined, { attempts: 0 })).toThrow(/`attempts` is a whole number/)
    const queue = createQueue<object>('mails')
    const queues = new Queues({ add: async () => ({ id: '1' }) } as never)
    for (const options of [{ attempts: 1.5 }, { backoff: -1 }, { delay: Number.NaN }]) {
      await expect(queues.add(queue, {}, options)).rejects.toThrow(/add\(\) to the queue mails/)
    }
    // A time that has passed: the job runs at once, as before.
    await expect(queues.add(queue, {}, { delay: -5 })).resolves.toEqual({ id: '1' })
  })
})

describe('the client', () => {
  const clientOf = (response: () => Response) =>
    createClient<{ things: typeof Object }>(
      { things: { one: { method: 'GET', path: '/things' } } },
      { fetch: response },
    ) as any

  test('reads a JSON type in any case, and nothing without a type as undefined', async () => {
    const json = new Headers({ 'content-type': 'Application/JSON' })
    expect(await clientOf(() => new Response('{"a":1}', { headers: json })).things.one()).toEqual({ a: 1 })
    expect(await clientOf(() => new Response(null)).things.one()).toBeUndefined()
  })

  test('refuses a cookie name that would make another cookie', async () => {
    const client = clientOf(() => new Response(null))
    await expect(client.things.one({ cookies: { 'a=b; c': 'x' } })).rejects.toThrow(/name of a cookie/)
  })
})

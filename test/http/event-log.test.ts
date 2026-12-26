import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest'
import { z } from 'zod'
import { createClient } from '../../src/client/index.js'
import { createClientManifest } from '../../src/client/manifest.js'
import {
  Controller,
  createApp,
  EventLog,
  type EventLogReadOptions,
  Get,
  type Input,
  Sse,
  SseMessage,
} from '../../src/index.js'

const signal = () => new AbortController().signal

/** The next message as `[id]` for one without data, or `[id, data]`. */
async function next<T>(reader: AsyncGenerator<unknown>): Promise<[string, T?]> {
  const { value } = await reader.next()
  const message = value as { id: string; data?: T }
  return value instanceof SseMessage ? [message.id, message.data] : [message.id]
}

/** A reader that has taken the id it gets on connecting. */
async function connect<T>(log: EventLog<T>, id?: string, options?: EventLogReadOptions<T>, abort = signal()) {
  const reader = log.read(id, abort, options)
  return { reader, id: (await next(reader))[0] }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('EventLog', () => {
  test('replays what was missed, then the live events, none lost and none twice', async () => {
    const log = new EventLog<number>()
    const first = log.add(1)
    log.add(2)
    const reader = log.read(first, signal())
    // Added between the call and the first message: part of the stream.
    log.add(3)
    expect(await next(reader)).toEqual([first])
    expect((await next(reader))[1]).toBe(2)
    expect((await next(reader))[1]).toBe(3)
    const waiting = reader.next()
    log.add(4, 'named')
    expect((await waiting).value).toMatchObject({ data: 4, event: 'named', id: log.lastId })
  })

  test('without an id only new events come, after the id of where it started', async () => {
    const log = new EventLog<number>()
    log.add(1)
    for (const none of [undefined, '']) {
      const before = log.lastId
      const { reader, id } = await connect(log, none)
      expect(id).toBe(before)
      log.add(2)
      expect((await next(reader))[1]).toBe(2)
    }
  })

  test('a client that saw no event loses none when the connection drops', async () => {
    const log = new EventLog<number>()
    const { reader, id } = await connect(log)
    await reader.return(undefined)
    log.add(1)
    const again = await connect(log, id)
    expect((await next(again.reader))[1]).toBe(1)
  })

  test('a heartbeat moves the id past what the filter left out, so there is no false 410', async () => {
    const log = new EventLog<string>({ size: 2 })
    const { reader, id } = await connect(log, undefined, { filter: (who) => who === 'me', heartbeat: 1000 })
    let last = id
    for (let round = 0; round < 3; round++) {
      const waiting = next(reader)
      log.add('them')
      log.add('them')
      await vi.advanceTimersByTimeAsync(1000)
      const message = await waiting
      expect(message).toEqual([log.lastId])
      last = message[0]
    }
    await reader.return(undefined)
    expect((await connect(log, last)).id).toBe(log.lastId)
    await expect(log.read(id, signal()).next()).rejects.toMatchObject({ status: 410 })
  })

  test('an id is never sent before an earlier event that passes the filter', async () => {
    const log = new EventLog<number>()
    const { reader } = await connect(log, undefined, { filter: (n) => n > 1, heartbeat: 1000 })
    const before = log.lastId
    log.add(1)
    const two = log.add(2)
    log.add(3)
    // Due before anything was read: it must carry the position, not the newest id.
    await vi.advanceTimersByTimeAsync(1000)
    expect(await next(reader)).toEqual([before])
    expect(await next(reader)).toEqual([two, 2])
    await vi.advanceTimersByTimeAsync(1000)
    expect(await next(reader)).toEqual([two])
    expect((await next(reader))[1]).toBe(3)
  })

  test('the default heartbeat is 15 seconds', async () => {
    const log = new EventLog<number>()
    const { reader, id } = await connect(log)
    let got = false
    const waiting = next(reader).finally(() => {
      got = true
    })
    await vi.advanceTimersByTimeAsync(14_999)
    expect(got).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await waiting).toEqual([id])
  })

  test('a filter that answers with a promise lets nothing through', async () => {
    const log = new EventLog<number>()
    const filter = (async () => true) as unknown as () => boolean
    const controller = new AbortController()
    const { reader } = await connect(log, undefined, { filter }, controller.signal)
    log.add(1)
    const waiting = reader.next()
    controller.abort()
    expect(await waiting).toMatchObject({ done: true })
  })

  test('refuses the id of another log, even where the number fits', async () => {
    const [log, other] = [new EventLog<number>(), new EventLog<number>()]
    for (const each of [log, other]) each.add(1)
    await expect(log.read(other.lastId, signal()).next()).rejects.toMatchObject({ status: 410 })
  })

  test('refuses an id it cannot continue from', async () => {
    const log = new EventLog<number>({ size: 2 })
    const start = log.lastId
    const ids = [1, 2, 3].map((n) => log.add(n))
    const epoch = start.split('-')[0]
    const hostile = [
      start, // too old: event 1 is gone
      `${epoch}-4`,
      `${epoch}-99999999999999999999`,
      `${epoch}--1`,
      `${epoch}-01`,
      `${epoch}-1.5`,
      '2',
      'x'.repeat(100_000),
      '__proto__',
    ]
    for (const id of hostile) {
      await expect(log.read(id, signal()).next()).rejects.toMatchObject({ status: 410 })
    }
    const { reader } = await connect(log, ids[0])
    expect([(await next(reader))[1], (await next(reader))[1]]).toEqual([2, 3])
  })

  test('a reader that falls behind the buffer is told', async () => {
    const log = new EventLog<number>({ size: 2 })
    const { reader } = await connect(log)
    log.add(1)
    expect((await next(reader))[1]).toBe(1)
    for (const n of [2, 3, 4]) log.add(n)
    await expect(reader.next()).rejects.toMatchObject({ status: 410 })
    expect(vi.getTimerCount()).toBe(0)
  })

  test('the timer is cleared on abort, and when the reader is left', async () => {
    const log = new EventLog<number>()
    const controller = new AbortController()
    const { reader } = await connect(log, undefined, {}, controller.signal)
    const waiting = reader.next()
    expect(vi.getTimerCount()).toBe(1)
    controller.abort()
    expect(vi.getTimerCount()).toBe(0)
    expect(await waiting).toMatchObject({ done: true })

    const left = await connect(log)
    await left.reader.return(undefined)
    expect(vi.getTimerCount()).toBe(0)

    const ended = await connect(log, undefined, {}, controller.signal)
    expect(vi.getTimerCount()).toBe(0)
    expect(await ended.reader.next()).toMatchObject({ done: true })
  })

  test('refuses a size or a heartbeat that is not a whole number above 0', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new EventLog({ size: bad })).toThrow('size must be')
      expect(() => new EventLog().read(undefined, signal(), { heartbeat: bad })).toThrow('milliseconds')
    }
    expect(() => new EventLog().read(undefined, signal(), { heartbeat: 2 ** 31 })).toThrow('milliseconds')
  })
})

describe('EventLog on a route', () => {
  const log = new EventLog<{ n: number; owner: string }>({ size: 3 })
  const resume = { headers: z.object({ 'last-event-id': z.string().optional() }) }
  // The schema of an event: an id without data is not one, and is not checked against it.
  const response = z.object({ n: z.number() })

  @Controller('feed')
  class Feed {
    @Get('', { ...resume, response })
    @Sse()
    async *events({ headers, signal }: Input<typeof resume>) {
      yield* log.read(headers['last-event-id'], signal, {
        filter: (event) => event.owner === 'me',
        heartbeat: 1000,
      })
    }
  }

  const make = async () => {
    const app = await createApp({ controllers: [Feed] })
    const client = createClient<{ feed: typeof Feed }>(createClientManifest(app, { feed: Feed }), {
      fetch: async (input, init) => app.fetch(new Request(`http://localhost${input}`, init)),
    })
    return { app, client }
  }

  test('a quiet feed answers at once, sends ids without data, and stops its timer at shutdown', async () => {
    const { app } = await make()
    const answer = await app.request('/feed')
    expect(answer.status).toBe(200)
    const reader = answer.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await reader.read()).value).toBe(`id: ${log.lastId}\n\n`)
    log.add({ n: 1, owner: 'them' })
    await vi.advanceTimersByTimeAsync(1000)
    expect((await reader.read()).value).toBe(`id: ${log.lastId}\n\n`)
    expect(vi.getTimerCount()).toBe(1)
    await app.close()
    expect((await reader.read()).done).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  test('the typed client hears every id, and resumes from the last', async () => {
    const { app, client } = await make()
    const start = log.lastId
    log.add({ n: 1, owner: 'me' })
    log.add({ n: 2, owner: 'them' })

    const ids: string[] = []
    const events = await client.feed.events(
      { headers: { 'last-event-id': start } },
      { onEventId: (id) => ids.push(id) },
    )
    expectTypeOf(events).toEqualTypeOf<AsyncIterable<{ n: number; owner: string }>>()
    const iterator = events[Symbol.asyncIterator]()
    expect((await iterator.next()).value).toEqual({ n: 1 })
    const waiting = iterator.next()
    // The id of the event that was left out arrives with no event of its own.
    await vi.advanceTimersByTimeAsync(1000)
    const skipped = log.lastId
    log.add({ n: 3, owner: 'me' })
    expect((await waiting).value).toEqual({ n: 3 })
    expect(ids).toContain(skipped)
    expect(ids.at(-1)).toBe(log.lastId)
    await iterator.return?.()

    log.add({ n: 4, owner: 'me' })
    log.add({ n: 5, owner: 'me' })
    log.add({ n: 6, owner: 'me' })
    log.add({ n: 7, owner: 'me' })
    await expect(client.feed.events({ headers: { 'last-event-id': start } })).rejects.toMatchObject({
      status: 410,
    })
    await app.close()
  })
})

import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { Controller, createApp, EventLogs, Get, type Input, Sse, SseMessage } from '../../src/index.js'

const signal = () => new AbortController().signal

/** Reads until the stream has nothing more to say, or fails: the data of the events. */
async function missed<T>(logs: EventLogs<T>, key: string, id: string): Promise<T[]> {
  const controller = new AbortController()
  const events = logs.read(key, id, controller.signal)
  const data: T[] = []
  await events.next()
  controller.abort()
  for await (const event of events) if (event instanceof SseMessage) data.push(event.data)
  return data
}

const gone = { status: 410 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('EventLogs', () => {
  test('a key has its own events, its own numbers and its own ids', async () => {
    const logs = new EventLogs<string>()
    const quiet = logs.lastId('quiet')
    const busy = logs.lastId('busy')
    for (let i = 0; i < 50; i++) logs.add('busy', `b${i}`)
    expect(logs.lastId('quiet')).toBe(quiet)
    expect(logs.add('quiet', 'q')).toMatch(/-1$/)
    expect(quiet.split('-')[0]).not.toBe(busy.split('-')[0])
    expect(await missed(logs, 'quiet', quiet)).toEqual(['q'])
    expect(await missed(logs, 'busy', busy)).toHaveLength(50)
    // An id of another key is no way into this one.
    await expect(missed(logs, 'quiet', busy)).rejects.toMatchObject(gone)
  })

  test('a live reader hears its own key alone', async () => {
    const logs = new EventLogs<string>()
    const events = logs.read('a', undefined, signal())
    await events.next()
    const waiting = events.next()
    logs.add('b', 'not yours')
    logs.add('a', 'yours', 'named')
    expect((await waiting).value).toMatchObject({ data: 'yours', event: 'named' })
    await events.return(undefined)
  })

  test('over maxLogs the one that was not used for the longest time goes, and its ids are a 410', async () => {
    const logs = new EventLogs<number>({ maxLogs: 2 })
    const a = logs.add('a', 1)
    const b = logs.add('b', 1)
    logs.add('a', 2)
    logs.add('c', 1) // 'b' goes
    expect(await missed(logs, 'a', a)).toEqual([2])
    await expect(missed(logs, 'b', b)).rejects.toMatchObject(gone)
    // As an id that is too old, and as one that was never given.
    await expect(missed(logs, 'b', 'unknown')).rejects.toMatchObject(gone)
  })

  test('a log with an open stream never goes, and one whose stream has ended is not next in line', async () => {
    const logs = new EventLogs<number>({ maxLogs: 2 })
    const first = logs.lastId('open')
    const events = logs.read('open', undefined, signal())
    await events.next()
    for (let i = 0; i < 20; i++) logs.add(`key ${i}`, i)
    const waiting = events.next()
    logs.add('open', 1)
    expect((await waiting).value).toMatchObject({ data: 1 })
    for (let i = 20; i < 40; i++) logs.add(`key ${i}`, i)
    // The client's connection drops, and another key comes before the client is back.
    await events.return(undefined)
    logs.add('another', 1)
    expect(await missed(logs, 'open', first)).toEqual([1])
    for (let i = 40; i < 42; i++) logs.add(`key ${i}`, i)
    await expect(missed(logs, 'open', first)).rejects.toMatchObject(gone)
  })

  test('with more open streams than maxLogs a new key still works, and the number falls when they end', async () => {
    const logs = new EventLogs<number>({ maxLogs: 1 })
    const open = ['a', 'b', 'c'].map((key) => logs.read(key, logs.lastId(key), signal()))
    // Begun one after the other, so the first two were dropped before anybody read them: refused,
    // and not left waiting for events that go to another log.
    await expect(open[0]!.next()).rejects.toMatchObject(gone)
    await expect(open[1]!.next()).rejects.toMatchObject(gone)
    await open[2]!.next()
    const id = logs.lastId('new')
    logs.add('new', 1)
    // Between the state and the stream, and before a client is back, the others go on.
    for (let round = 0; round < 3; round++) {
      logs.add('c', round)
      expect(await missed(logs, 'new', id)).toEqual([1])
    }
    await open[2]!.return(undefined)
    await expect(missed(logs, 'new', id)).rejects.toMatchObject(gone)
  })

  test('over maxEvents the longest log pays, and a quiet key loses nothing', async () => {
    const logs = new EventLogs<number>({ maxEvents: 10 })
    const quiet = logs.lastId('quiet')
    logs.add('quiet', 1)
    logs.add('quiet', 2)
    const busy = logs.lastId('busy')
    const ids = Array.from({ length: 100 }, (_, i) => logs.add('busy', i))
    expect(await missed(logs, 'quiet', quiet)).toEqual([1, 2])
    await expect(missed(logs, 'busy', busy)).rejects.toMatchObject(gone)
    expect(await missed(logs, 'busy', ids[91]!)).toEqual([92, 93, 94, 95, 96, 97, 98, 99])
    await expect(missed(logs, 'busy', ids[90]!)).rejects.toMatchObject(gone)
  })

  test('what a dropped log held, and what `size` drops, is free for others', async () => {
    const logs = new EventLogs<number>({ size: 3, maxLogs: 2, maxEvents: 6 })
    for (let round = 0; round < 5; round++) {
      for (const key of ['a', 'b', 'c']) {
        const before = logs.lastId(key)
        for (let i = 0; i < 3; i++) logs.add(key, i)
        expect(await missed(logs, key, before)).toEqual([0, 1, 2])
        logs.add(key, 3)
        await expect(missed(logs, key, before)).rejects.toMatchObject(gone)
      }
    }
  })

  test('a caught up reader gets each event, also with more logs than maxEvents', async () => {
    const logs = new EventLogs<number>({ maxEvents: 1 })
    const readers = ['a', 'b', 'c'].map((key) => logs.read(key, undefined, signal()))
    for (const reader of readers) await reader.next()
    for (let round = 0; round < 3; round++) {
      const waiting = readers.map((reader) => reader.next())
      for (const key of ['a', 'b', 'c']) logs.add(key, round)
      for (const { value } of await Promise.all(waiting)) expect(value).toMatchObject({ data: round })
    }
    for (const reader of readers) await reader.return(undefined)
  })

  test('keeps to its limits and loses nothing that it need not, whatever happens in what order', async () => {
    let seed = 1
    const random = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647
      return seed % below
    }
    const limits = { size: 5, maxLogs: 3, maxEvents: 12 }
    const logs = new EventLogs<number>(limits)
    // The same rules, written down plainly: idle ones in the order of their use.
    type Plain = { key: string; events: number[]; since: string; streams: AsyncGenerator<unknown>[] }
    let plain: Plain[] = []
    const use = (key: string) => {
      const known = plain.find((log) => log.key === key)
      const log = known ?? { key, events: [], since: logs.lastId(key), streams: [] }
      plain = [...plain.filter((other) => other !== log), log]
      const idle = plain.filter(({ streams }) => streams.length === 0)
      if (idle.length > limits.maxLogs) plain = plain.filter((other) => other !== idle[0])
      return log
    }
    for (let step = 0; step < 3000; step++) {
      // At the end only what is there gets events, so that nothing is dropped and all is full.
      const last = step >= 2900
      const key = last ? plain[random(plain.length)]!.key : `key ${random(8)}`
      const what = last ? 0 : random(10)
      if (what < 7) {
        const log = use(key)
        log.events.push(step)
        logs.add(key, step)
        if (log.events.length > limits.size) log.events.shift()
      } else if (what === 7) {
        const log = use(key)
        const stream = logs.read(key, undefined, signal())
        await stream.next()
        log.streams.push(stream)
      } else {
        const log = plain.find(({ key: of, streams }) => of === key && streams.length > 0)
        if (log) {
          await log.streams.pop()!.return(undefined)
          use(key)
        }
      }
    }
    // Which of two equally long logs pays is not said, so the sum is what is compared.
    let kept = 0
    for (const { key, events, since } of [...plain]) {
      const newest = Number(logs.lastId(key).split('-')[1])
      let number = newest
      const id = (n: number) => `${since.split('-')[0]}-${n}`
      while (number > 0 && (await missed(logs, key, id(number - 1)).catch(() => undefined))) number--
      const data = await missed(logs, key, id(number))
      expect(data).toEqual(events.slice(events.length - data.length))
      expect(data.length).toBeGreaterThan(0)
      kept += data.length
    }
    expect(plain.length).toBeGreaterThan(limits.maxLogs)
    expect(kept).toBe(limits.maxEvents)
  })

  test('a key that is used again and again takes no memory', () => {
    setFlagsFromString('--expose-gc')
    const gc: () => void = runInNewContext('gc')
    const heap = () => {
      gc()
      return process.memoryUsage().heapUsed / 1e6
    }
    const logs = new EventLogs<number>({ size: 5 })
    const use = (times: number) => {
      for (let i = 0; i < times; i++) logs.add(`key ${i % 3}`, i)
    }
    use(20_000)
    const before = heap()
    use(300_000)
    expect(heap() - before).toBeLessThan(10)
    expect(logs.lastId('key 0')).toBeTypeOf('string')
  })

  test('refuses an empty key and wrong numbers', () => {
    const logs = new EventLogs()
    expect(() => logs.add('', 1)).toThrow('the key is empty')
    expect(() => logs.read(undefined as never, undefined, signal())).toThrow('the key is empty')
    for (const name of ['size', 'maxLogs', 'maxEvents']) {
      expect(() => new EventLogs({ [name]: 0 })).toThrow(`${name} must be a whole number above 0`)
    }
  })

  test('in a route: the stream counts as open until the client leaves, and a dropped log is a 410', async () => {
    const logs = new EventLogs<string>({ maxLogs: 1 })
    const resume = {
      params: z.object({ tenant: z.string() }),
      headers: z.object({ 'last-event-id': z.string().optional() }),
    }
    @Controller('feeds')
    class Feeds {
      @Get(':tenant', resume)
      @Sse()
      async *events({ params, headers, signal }: Input<typeof resume>) {
        yield* logs.read(params.tenant, headers['last-event-id'], signal)
      }
    }
    const app = await createApp({ controllers: [Feeds], logger: false })
    const headers = { 'last-event-id': logs.lastId('a') }
    const response = await app.request('/feeds/a', { headers })
    logs.add('b', 'another')
    logs.add('a', 'mine')
    const reader = response.body!.getReader()
    let text = ''
    while (!text.includes('data:')) text += new TextDecoder().decode((await reader.read()).value)
    expect(text).toContain('data: "mine"')
    await reader.cancel()
    await new Promise((resolve) => setTimeout(resolve, 20))
    logs.add('b', 'another')
    expect((await app.request('/feeds/a', { headers })).status).toBe(410)
    await app.close()
  })
})

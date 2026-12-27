import { createTestApp } from 'hinojs/testing'
import { afterEach, expect, test, vi } from 'vitest'
import { Bank, options, type Send, Transfers } from './app.js'

afterEach(() => {
  vi.useRealTimers()
})

const away = () => new Response(null, { status: 503 })
const euro = () => Response.json({ currency: 'EUR', rate: 1 })

/** A bank that gives these answers, one after another, and then the last one again. */
function bankOf(...answers: Array<() => Response>) {
  let calls = 0
  return vi.fn<Send>(async () => answers[Math.min(calls++, answers.length - 1)]!())
}

test('a bank that fails twice and then answers is asked three times', async () => {
  const send = bankOf(away, away, euro)
  const app = await createTestApp(options(send))
  const response = await app.request('/rates/EUR')
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ currency: 'EUR', rate: 1 })
  expect(send).toHaveBeenCalledTimes(3)
})

test('a currency that the bank does not know is not asked for again', async () => {
  const send = bankOf(() => new Response(null, { status: 404 }))
  const app = await createTestApp(options(send))
  expect((await app.request('/rates/XXX')).status).toBe(404)
  expect(send).toHaveBeenCalledTimes(1)
  // It is an answer, and no failure of the bank.
  expect(app.get(Bank).circuit.state).toBe('closed')
})

test('after five failures in a row nobody asks the bank for a while', async () => {
  const send = bankOf(away)
  const app = await createTestApp(options(send))
  // Three attempts, and the error of the bank.
  expect((await app.request('/rates/EUR')).status).toBe(500)
  // Two more, and the third is refused.
  const refused = await app.request('/rates/EUR')
  expect(refused.status).toBe(503)
  expect(refused.headers.get('retry-after')).toBe('10')
  expect(send).toHaveBeenCalledTimes(5)

  expect((await app.request('/rates/EUR')).status).toBe(503)
  expect(send).toHaveBeenCalledTimes(5)
})

test('a transfer whose answer was lost is made once', async () => {
  const made = new Map<string, string>()
  let lost = 0
  const app = await createTestApp(
    options(async (_path, init) => {
      const key = new Headers(init.headers).get('idempotency-key')!
      if (!made.has(key)) made.set(key, `receipt ${made.size + 1}`)
      // The bank has done it, and the connection breaks.
      if (lost++ === 0) throw new TypeError('fetch failed')
      return Response.json({ receipt: made.get(key) })
    }),
  )
  expect(await app.get(Transfers).send({ id: '7', amount: 100 })).toEqual({ receipt: 'receipt 1' })
  expect(lost).toBe(2)
  expect([...made.keys()]).toEqual(['transfer-7'])
})

test('a bank that never answers holds nobody', async () => {
  vi.useFakeTimers()
  const signals: AbortSignal[] = []
  const app = await createTestApp(
    options((_path, init) => {
      signals.push(init.signal!)
      return new Promise(() => {})
    }),
  )
  const settled = app.get(Transfers).settle({ id: '8', amount: 100 })
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await settled).toBe('later')
  // Each attempt was ended, and not only left alone.
  expect(signals).toHaveLength(3)
  expect(signals.every((signal) => signal.aborted)).toBe(true)
})

import { expect, test, vi } from 'vitest'
import { Gate } from '../src/drizzle/gate.js'
import { memoryStore } from '../src/lock/index.js'
import { repeat } from '../src/resilience/repeat.js'

test('a transaction gate that is closed as a turn comes runs nothing of it', async () => {
  const gate = new Gate({ probe: () => {} })
  const ran: string[] = []
  const first = gate.run(() => void ran.push('first')).then(() => gate.close())
  const second = gate.run(() => void ran.push('second'))
  await first
  await expect(second).rejects.toThrow('the SQLite database is closed')
  expect(ran).toEqual(['first'])
})

test('the pause of a repeated call is none on a signal that `when` has aborted', async () => {
  const abort = new AbortController()
  let calls = 0
  const made = repeat(
    () => {
      calls++
      throw new Error('down')
    },
    {
      attempts: 3,
      backoff: 1e9,
      maxBackoff: 1e9,
      signal: abort.signal,
      when: () => {
        abort.abort(new Error('enough'))
        return true
      },
    },
  )
  const ended = made.catch((error: Error) => error.message)
  expect(await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 100, 'pauses'))])).toBe(
    'enough',
  )
  expect(calls).toBe(1)
})

test('memoryStore() of locks drops those whose time is over', async () => {
  const set = Map.prototype.set
  let locks: Map<unknown, unknown> | undefined
  const spy = vi.spyOn(Map.prototype, 'set').mockImplementation(function (this: Map<unknown, unknown>, k, v) {
    if (k === 'name-0') locks = this
    return set.call(this, k, v)
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const store = memoryStore()
    for (let i = 0; i < 1000; i++) await store.acquire(`name-${i}`, 'a', 10)
    await store.acquire('kept', 'a', 60_000)
    vi.advanceTimersByTime(20)
    for (let i = 0; i < 1100; i++) await store.acquire(`more-${i}`, 'a', 60_000)
    expect(locks!.size).toBe(1101)
    expect(await store.release('kept', 'a')).toBe(true)
  } finally {
    vi.useRealTimers()
    spy.mockRestore()
  }
})

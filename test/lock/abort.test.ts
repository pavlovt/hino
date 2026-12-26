import { describe, expect, test, vi } from 'vitest'
import { createApp } from '../../src/index.js'
import {
  LockAbortedError,
  type LockStore,
  Locks,
  LockUnavailableError,
  locks,
  memoryStore,
} from '../../src/lock/index.js'

const instance = async (store: LockStore) =>
  (await createApp({ plugins: [locks({ store })], logger: false })).get(Locks)

/** A signal that counts its listeners, and the function that aborts it. */
function counted() {
  const controller = new AbortController()
  const { signal } = controller
  let listeners = 0
  const add = signal.addEventListener.bind(signal)
  const remove = signal.removeEventListener.bind(signal)
  signal.addEventListener = (...args: Parameters<typeof add>) => {
    listeners++
    add(...args)
  }
  signal.removeEventListener = (...args: Parameters<typeof remove>) => {
    listeners--
    remove(...args)
  }
  return { signal, abort: (reason: unknown) => controller.abort(reason), listeners: () => listeners }
}

/** A store whose `acquire` answers when it is told to. The lock is taken when it is asked, as in Redis. */
function slowStore() {
  const store = memoryStore()
  const answers: Array<() => void> = []
  const calls: string[] = []
  const slow: LockStore = {
    acquire(...args) {
      calls.push('acquire')
      const fence = store.acquire(...args)
      return new Promise((resolve) => answers.push(() => resolve(fence)))
    },
    extend: store.extend,
    release(...args) {
      calls.push('release')
      return store.release(...args)
    },
  }
  return { store, slow, answers, calls }
}

describe('the signal of the caller', () => {
  test('ends the wait at once with its reason, and the work never runs', async () => {
    const store = memoryStore()
    await store.acquire('a', 'another', 60_000)
    const one = await instance(store)
    const asked = vi.spyOn(store, 'acquire')
    const never = vi.fn()
    const { signal, abort, listeners } = counted()
    const waiting = one.run('a', never, { wait: 60_000, signal })
    // Long enough for the pauses between two questions to have grown to their longest.
    await new Promise((resolve) => setTimeout(resolve, 400))
    const reason = new Error('the client has gone')
    const since = performance.now()
    abort(reason)
    await expect(waiting).rejects.toMatchObject({ name: 'LockAbortedError', lock: 'a', cause: reason })
    expect(performance.now() - since).toBeLessThan(60)
    expect(listeners()).toBe(0)

    // It is out of the line: nobody asks any more, and the next one gets the lock.
    const questions = asked.mock.calls.length
    await store.release('a', 'another')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(asked.mock.calls.length).toBe(questions)
    expect(await one.run('a', () => 'free')).toBe('free')
    expect(never).not.toHaveBeenCalled()
  })

  test('that has aborted already asks the store nothing', async () => {
    const { slow, calls } = slowStore()
    const never = vi.fn()
    const run = (await instance(slow)).run('a', never, { signal: AbortSignal.abort('gone') })
    await expect(run).rejects.toMatchObject({ name: 'LockAbortedError', cause: 'gone' })
    expect(calls).toEqual([])
    expect(never).not.toHaveBeenCalled()
  })

  test('while the store is asked gives back the lock that it was about to get', async () => {
    const { store, slow, answers, calls } = slowStore()
    const never = vi.fn()
    const { signal, abort, listeners } = counted()
    const run = (await instance(slow)).run('a', never, { signal })
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    abort('gone')
    await expect(run).rejects.toMatchObject({ name: 'LockAbortedError', cause: 'gone' })
    expect(listeners()).toBe(0)
    expect(calls).toEqual(['acquire', 'release'])
    expect(store.acquire('a', 'the next one', 100)).toBeTypeOf('number')
    answers[0]!()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(never).not.toHaveBeenCalled()
  })

  test('at any moment after the answer: the work has begun, or the lock is given back', async () => {
    // One microtask later each time, through all of them between the answer and the work.
    let gone = 0
    let begun = 0
    for (let ticks = 0; ticks < 20; ticks++) {
      const { store, slow, answers } = slowStore()
      const controller = new AbortController()
      let worked = false
      const run = (await instance(slow)).run(
        'a',
        () => {
          worked = true
          return controller.signal.aborted
        },
        { signal: controller.signal },
      )
      const settled = run.catch((reason) => reason)
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      answers[0]!()
      for (let i = 0; i < ticks; i++) await Promise.resolve()
      controller.abort('gone')
      // Work that begins never finds the signal aborted.
      if ((await settled) instanceof LockAbortedError) {
        gone++
        expect(worked).toBe(false)
      } else {
        begun++
        expect(await settled).toBe(false)
      }
      expect(store.acquire('a', 'the next one', 100)).toBeTypeOf('number')
    }
    expect(gone).toBeGreaterThan(0)
    expect(begun).toBeGreaterThan(0)
  })

  test('says nothing to work that runs, whose own signal is for a lost lock', async () => {
    const one = await instance(memoryStore())
    const { signal, abort, listeners } = counted()
    const result = one.run(
      'a',
      async (lock) => {
        expect(listeners()).toBe(0)
        abort('gone')
        await new Promise((resolve) => setTimeout(resolve, 5))
        return lock.signal.aborted
      },
      { signal },
    )
    expect(await result).toBe(false)
  })

  test('that did not abort leaves the errors of the store as they are', async () => {
    const one = await instance({
      ...memoryStore(),
      acquire: () => Promise.reject(new Error('down')),
    })
    const { signal, listeners } = counted()
    await expect(one.run('a', () => 1, { signal })).rejects.toThrow(LockUnavailableError)
    expect(listeners()).toBe(0)
  })

  test('gives the lock back when the release has overtaken the acquire, as over a pool', async () => {
    const store = memoryStore()
    const take: Array<() => void> = []
    // The lock is taken when Redis gets the command, which is after it got the release.
    const pool: LockStore = {
      ...store,
      acquire: (...args) => new Promise((resolve) => take.push(() => resolve(store.acquire(...args)))),
    }
    const { signal, abort } = counted()
    const run = (await instance(pool)).run('a', () => {}, { signal })
    await vi.waitFor(() => expect(take).toHaveLength(1))
    abort('gone')
    await expect(run).rejects.toThrow(LockAbortedError)
    await new Promise((resolve) => setTimeout(resolve, 5))
    take[0]!()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(store.acquire('a', 'the next one', 100)).toBeTypeOf('number')
  })

  test('a store that is down is not in the log for each client that leaves', async () => {
    const lines: string[] = []
    const at = (message: string) => void lines.push(message)
    const down = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      throw new Error('down')
    }
    const app = await createApp({
      plugins: [locks({ store: { acquire: down, extend: down, release: down } })],
      logger: { debug: at, info: at, warn: at, error: at },
    })
    const controller = new AbortController()
    const run = app.get(Locks).run('a', () => {}, { signal: controller.signal })
    const refused = expect(run).rejects.toThrow(LockAbortedError)
    controller.abort('gone')
    await refused
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(lines).toEqual([])
  })

  test('a lock that cannot be given back is in the log', async () => {
    for (const answerFirst of [false, true]) {
      const { slow, answers } = slowStore()
      const lines: string[] = []
      const at = (message: string) => void lines.push(message)
      const store: LockStore = { ...slow, release: () => Promise.reject(new Error('down')) }
      const app = await createApp({
        plugins: [locks({ store })],
        logger: { debug: at, info: at, warn: at, error: at },
      })
      const controller = new AbortController()
      const run = app.get(Locks).run('a', () => {}, { signal: controller.signal })
      const refused = expect(run).rejects.toThrow(LockAbortedError)
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      if (answerFirst) answers[0]!()
      controller.abort('gone')
      await refused
      answers[0]!()
      await vi.waitFor(() =>
        expect(lines).toEqual(['A lock could not be given back. It ends with its lifetime']),
      )
    }
  })
})

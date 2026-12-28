import { afterEach, expect, test, vi } from 'vitest'
import { StoreGate, StoreRestsError } from '../src/store-call.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test('a try that never comes to its end does not keep the store away for good', async () => {
  vi.useFakeTimers()
  const gate = new StoreGate()
  const hangs = () => new Promise<never>(() => {})
  for (let i = 0; i < 3; i++) {
    const late = expect(gate.ask(hangs)).rejects.toThrow('did not answer')
    await vi.advanceTimersByTimeAsync(1000)
    await late
  }
  await vi.advanceTimersByTimeAsync(1000)
  // As when Cloudflare ends the request: its time limit goes with it.
  vi.spyOn(globalThis, 'setTimeout').mockReturnValueOnce(0 as never)
  let answer = (_: string) => {}
  const lost = gate.ask(() => new Promise<string>((resolve) => (answer = resolve)))
  await vi.advanceTimersByTimeAsync(1000)
  await expect(gate.ask(() => 1)).rejects.toThrow(StoreRestsError)
  await vi.advanceTimersByTimeAsync(1)
  // The next one tries, and still one at a time.
  const next = expect(gate.ask(hangs)).rejects.toThrow('did not answer')
  await expect(gate.ask(() => 1)).rejects.toThrow(StoreRestsError)
  await vi.advanceTimersByTimeAsync(1000)
  await next
  answer('late')
  expect(await lost).toBe('late')
  expect(await gate.ask(() => 1)).toBe(1)
})

test('an error of a call from before it hung does not let the others through again', async () => {
  vi.useFakeTimers()
  const gate = new StoreGate()
  const hangs = () => new Promise<never>(() => {})
  const late = [1, 2, 3].map(() => expect(gate.ask(hangs)).rejects.toThrow('did not answer'))
  await vi.advanceTimersByTimeAsync(500)
  const old = [1, 2].map(() => {
    let end = { resolve: (_: string) => {}, reject: (_: Error) => {} }
    const asked = gate.ask(() => new Promise<string>((resolve, reject) => (end = { resolve, reject })))
    asked.catch(() => {})
    return { asked, end }
  })
  await vi.advanceTimersByTimeAsync(500)
  await Promise.all(late)
  // The connection breaks.
  old[0]!.end.reject(new Error('reset'))
  await expect(old[0]!.asked).rejects.toThrow('reset')
  await expect(gate.ask(() => 1)).rejects.toThrow(StoreRestsError)
  // An answer is one, whenever it was asked for.
  old[1]!.end.resolve('there')
  expect(await old[1]!.asked).toBe('there')
  expect(await gate.ask(() => 1)).toBe(1)
})

test('an error of the call that tries after the rest lets the others through', async () => {
  vi.useFakeTimers()
  const gate = new StoreGate()
  const late = [1, 2, 3].map(() =>
    expect(gate.ask(() => new Promise<never>(() => {}))).rejects.toThrow('did not answer'),
  )
  await vi.advanceTimersByTimeAsync(1000)
  await Promise.all(late)
  await vi.advanceTimersByTimeAsync(1000)
  await expect(gate.ask(() => Promise.reject(new Error('wrong type')))).rejects.toThrow('wrong type')
  expect(await gate.ask(() => 1)).toBe(1)
})

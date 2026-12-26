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

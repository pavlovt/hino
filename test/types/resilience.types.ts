// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { createApp } from '../../src/index.js'
import { circuitBreaker, resilienceErrors, retry, timeout } from '../../src/resilience/index.js'

const load = async (signal: AbortSignal) => (signal.aborted ? 0 : 1)

export async function calls() {
  const one: number = await timeout(1_000, load)
  const two: number = await retry(({ signal }) => load(signal), { safe: true })
  const three: string = await retry(({ idempotencyKey }) => idempotencyKey, { idempotencyKey: 'a' })
  const four: number = await circuitBreaker('a').run(() => timeout(1_000, load))

  // @ts-expect-error: whether the call may be made twice has to be said
  await retry(({ signal }) => load(signal), {})
  // @ts-expect-error: one that is not safe needs a key
  await retry(({ signal }) => load(signal), { safe: false })
  // @ts-expect-error: without a key in the options the call is given none
  await retry(({ idempotencyKey }) => idempotencyKey, { safe: true })
  // @ts-expect-error: the call returns a number
  const wrong: string = await timeout(1_000, load)
  return [one, two, three, four, wrong]
}

await createApp({ mapError: resilienceErrors() })
await createApp({ mapError: [resilienceErrors(), () => undefined] })

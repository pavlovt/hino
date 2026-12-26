// Two requests of one isolate, of which one waits for what the other has begun, on workerd.
import { generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { sign } from 'hono/jwt'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { root } from './harness.js'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** How long the server elsewhere takes. */
const SLOW = 400

const asked = new Map<string, number>()
const count = (path: string) => asked.get(path) ?? 0
/** Paths that get no answer, and an error. */
const hanging = new Set<string>()
const failing = new Set<string>()
let elsewhere: Server
let server: ReturnType<typeof import('wrangler')['createTestHarness']>
let base: URL

/** Over a connection of its own, so that a client can leave. A request that hangs is an answer here too. */
async function ask(
  path: string,
  init: RequestInit = {},
  longest = 6000,
): Promise<{ status: number | string; body: any }> {
  const { signal, ...rest } = init
  const limit = AbortSignal.timeout(longest)
  try {
    const response = await fetch(new URL(path, base), {
      ...rest,
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
    })
    const text = await response.text()
    return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text.slice(0, 200) }
  } catch (error) {
    return { status: signal?.aborted ? 'left' : `hangs: ${(error as Error).name}`, body: undefined }
  }
}

/** A begins, B comes while it runs, and A's client leaves then if it is told to. */
async function pair(path: string, { leaves = false, init = {} as RequestInit } = {}) {
  const client = new AbortController()
  const a = ask(path, { ...init, signal: client.signal })
  await sleep(100)
  const b = ask(path, init)
  await sleep(100)
  if (leaves) client.abort()
  return Promise.all([a, b])
}

beforeAll(async () => {
  elsewhere = createServer((request, response) => {
    const path = request.url!
    asked.set(path, count(path) + 1)
    if (path.startsWith('/hangs') || hanging.has(path)) return
    setTimeout(() => {
      response.statusCode = path.startsWith('/fail') || failing.has(path) ? 500 : 200
      const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'one', alg: 'RS256', use: 'sig' }
      response.end(path === '/jwks' ? JSON.stringify({ keys: [jwk] }) : `value ${count(path)}`)
    }, SLOW)
  })
  await new Promise<void>((resolve) => elsewhere.listen(0, '127.0.0.1', resolve))
  const { createTestHarness } = await import('wrangler')
  const config = {
    name: 'shared',
    main: 'shared.fixture.ts',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    vars: { SLOW: `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}` },
  }
  server = createTestHarness({ root, workers: [{ config }] })
  base = new URL((await server.listen()).url)
}, 90_000)
afterAll(async () => {
  await server?.close()
  elsewhere?.closeAllConnections()
  elsewhere?.close()
})

it('the boot is waited for by all, also when the first client leaves', async () => {
  const [, b] = await pair('/boots', { leaves: true })
  expect(b).toEqual({ status: 200, body: { boots: 1 } })
})

describe('Cache.getOrSet()', () => {
  it.each(['fetch', 'timer'])('two at a time, with a %s', async (by) => {
    const [a, b] = await pair(`/load/both-${by}?by=${by}`)
    expect([a.status, b.status]).toEqual([200, 200])
    expect(b.body).toEqual(a.body)
  })

  it.each(['fetch', 'timer'])('the first client leaves, with a %s', async (by) => {
    const path = `/load/left-${by}?by=${by}`
    const [a, b] = await pair(path, { leaves: true })
    expect([a.status, b.status]).toEqual(['left', 200])
    expect((await ask(path)).body).toEqual(b.body)
  })

  it('the load fails', async () => {
    const answers = await pair('/load/failed?fail')
    expect(answers.map(({ status }) => status)).toEqual([500, 500])
    expect((await ask('/load/failed')).status).toBe(200)
  })
})

it('the health of the app', async () => {
  for (const leaves of [false, true]) {
    const [, b] = await pair('/health', { leaves })
    expect(b).toMatchObject({ status: 200, body: { status: 'ok' } })
    // Open to everyone, so the next calls get the same result, until a second has passed.
    const before = count('/health')
    expect(await ask('/health')).toEqual(b)
    expect(count('/health')).toBe(before)
    await sleep(1100)
  }
})

/** A request with a token of the key `kid`. */
async function signedIn(kid = 'one'): Promise<RequestInit> {
  const key = { ...privateKey.export({ format: 'jwk' }), kid, alg: 'RS256' }
  const token = await sign({ sub: 'ada', exp: Math.floor(Date.now() / 1000) + 600 }, key as never, 'RS256')
  return { headers: { authorization: `Bearer ${token}` } }
}

describe('the keys of a JWKS', () => {
  it('two at a time, and the first client leaves', async () => {
    const init = await signedIn()
    for (const leaves of [false, true, false]) {
      const [, b] = await pair('/me', { init, leaves })
      expect(b.status).toBe(200)
      // The keys are old then, and each round fetches them anew.
      await sleep(700)
    }
  })

  it('a fetch that no request waits for comes to its end after the answer', async () => {
    const init = await signedIn()
    failing.add('/jwks')
    // It waits, the provider is away, and the keys of before are good still.
    expect((await ask('/me', init)).status).toBe(200)
    await sleep(200)
    failing.clear()
    const before = count('/jwks')
    // Now they do not wait, and one of them fetches for all.
    const began = performance.now()
    const answers = await Promise.all([ask('/me', init), ask('/me', init), ask('/me', init)])
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(performance.now() - began).toBeLessThan(SLOW)
    await sleep(SLOW + 100)
    expect(count('/jwks')).toBe(before + 1)
    // It was heard: the keys are new, and nobody fetches.
    expect((await ask('/me', init)).status).toBe(200)
    expect(count('/jwks')).toBe(before + 1)
  })
})

describe('turns at the guards', () => {
  const address = (last: number) => ({ headers: { 'cf-connecting-ip': `203.0.113.${last}` } })

  it('are given on from one request to the next', async () => {
    const all = (path: string, last: number) =>
      Promise.all(Array.from({ length: 6 }, () => ask(path, address(last)).then(({ status }) => status)))
    expect(await all('/guarded?pass', 1)).toEqual(Array(6).fill(200))
    // Two refusals are enough, and a third request may be at the guard when the second of them is counted.
    const refused = await all('/guarded', 2)
    expect(refused.filter((status) => status === 429).length).toBeGreaterThanOrEqual(3)
    expect(refused.every((status) => status === 429 || status === 403)).toBe(true)
  })

  it('are given on after ten seconds too when the first who waited has left', async () => {
    const client = new AbortController()
    const stuck = [1, 2].map(() => ask('/guarded?hangs', address(3), 13_000))
    await sleep(100)
    const first = ask('/guarded?pass', { ...address(3), signal: client.signal })
    await sleep(100)
    const second = ask('/guarded?pass', address(3), 13_000)
    await sleep(100)
    client.abort()
    expect((await first).status).toBe('left')
    expect((await second).status).toBe(200)
    await Promise.all(stuck)
  }, 20_000)
})

it('a request that Cloudflare ends in the middle leaves nobody waiting', async () => {
  // Its client leaves, and what it runs has thirty seconds from then on.
  await sleep(600)
  const init = await signedIn()
  hanging.add('/jwks').add('/health').add('/load/killed')
  const paths = ['/load/killed', '/load/killed-timer?by=timer&ms=100000', '/health', '/me']
  const begun = await Promise.all(
    paths.map((path) => ask(path, { ...init, signal: AbortSignal.timeout(500) })),
  )
  expect(begun.map(({ status }) => status)).toEqual(paths.map(() => 'left'))
  await sleep(33_000)
  hanging.clear()
  const answers = await Promise.all(paths.map((path) => ask(path.replace('100000', '5'), init)))
  expect(answers.map(({ status }) => status)).toEqual(paths.map(() => 200))
}, 60_000)

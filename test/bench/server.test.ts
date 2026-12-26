import { expect, test } from 'vitest'
import { gapsOf, unaskedOf } from '../../bench/frameworks/load/doubts.js'
import { startLoad, startServer } from '../../bench/load/index.js'

const start = () => startServer(new URL('./probed.ts', import.meta.url), { execArgv: ['--import', 'tsx'] })

test('a server that is killed rejects what it is asked, and ends nothing else', async () => {
  const unhandled: unknown[] = []
  const note = (error: unknown) => unhandled.push(error)
  process.on('uncaughtException', note).on('unhandledRejection', note)
  try {
    const server = await start()
    await server.begin()
    expect(server.ended).toBe(false)
    const load = await startLoad({
      url: server.url,
      requests: [{ name: 'x', variants: [{ path: '/' }] }],
      connections: 4,
      duration: 2000,
    })
    const sent = load.go()
    process.kill(server.pid, 'SIGKILL')
    // Asked at once, while this process does not know yet that the server is gone.
    await expect(server.read()).rejects.toThrow(/server/)
    expect((await sent).errors).toBeGreaterThan(0)
    expect(server.ended).toBe(true)
    await expect(server.read()).rejects.toThrow('The server is gone')
    await server.stop()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(unhandled).toEqual([])
  } finally {
    process.off('uncaughtException', note).off('unhandledRejection', note)
  }
}, 30_000)

test('the last reading ends the timers and still has the cost', async () => {
  const server = await start()
  await server.begin()
  await fetch(server.url)
  expect((await server.end()).cpu).toBeGreaterThanOrEqual(0)
  await server.stop()
}, 30_000)

test('every part of the whole list that is missing or has too few rounds is a gap', () => {
  const key = (variant: string) => ({ group: 'equal', request: 'json', variant, kind: 'latency' })
  const whole = [key('hino'), key('hono'), key('express')]
  const parts = [
    { ...key('hino'), rounds: [1, 2, 3, 4, 5] },
    { ...key('hono'), rounds: [1, 2] },
  ]
  expect(gapsOf(whole, parts, 5)).toEqual([
    'equal json hono latency: 2 of 5 rounds',
    'equal json express latency: 0 of 5 rounds',
  ])
})

test('a rate that was found without a variant of the main table is a doubt', () => {
  const rates = { json: { found: { hino: 2, hono: 1 } }, row: { found: { hino: 2, hono: 1, express: 1 } } }
  expect(unaskedOf(rates, ['hino', 'hono', 'express'])).toEqual([
    'the rate for json was found without express',
  ])
})

import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, onTestFinished, test } from 'vitest'
import {
  Fifo,
  generate,
  type LoadRequest,
  problemsOf,
  ResponseReader,
  random,
  summary,
} from '../../bench/load/generator.js'
import { runLoad } from '../../bench/load/index.js'
import { type CpuProfile, sharesOf } from '../../bench/load/profile.js'
import { problemsOfRound, valueFrom } from '../../bench/orders/report.js'

/** The load generator of `bench/`: a wrong number there would be believed. */
async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const get = (path: string, more: Partial<LoadRequest> = {}): LoadRequest => ({
  name: path,
  variants: [{ path }],
  ...more,
})

test('the end of an answer is found wherever the bytes are cut', () => {
  const answers = Buffer.from(
    [
      'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello',
      'HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 201 Created\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhe\r\nl\r\n3;x=y\r\nabc\r\n0\r\n\r\n',
      'HTTP/1.1 204 No Content\r\n\r\n',
      'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\nx-trailer: 1\r\n\r\n',
      'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\ncontent-length: 0\r\n\r\n',
    ].join(''),
  )
  for (const size of [1, 2, 3, 7, 50, answers.length]) {
    const found: Array<[number, boolean]> = []
    const reader = new ResponseReader((status, close) => found.push([status, close]))
    for (let at = 0; at < answers.length; at += size) reader.push(answers.subarray(at, at + size))
    expect(found, `in pieces of ${size}`).toEqual([
      [200, false],
      [201, false],
      [204, false],
      [200, false],
      [503, true],
    ])
  }
})

test('counts what the server answered, for each kind of request and by its weight', async () => {
  const seen = { '/a': 0, '/b': 0 }
  const url = await serve((request, response) => {
    seen[request.url as '/a']++
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      if (request.method === 'POST') response.writeHead(body === '{"n":"ü"}' ? 201 : 400).end('made')
      else response.write('one', () => response.end('two')) // chunked
    })
  })
  const result = await generate({
    url,
    connections: 8,
    duration: 300,
    requests: [
      get('/a', { weight: 3 }),
      { name: '/b', status: 201, variants: [{ method: 'POST', path: '/b', body: '{"n":"ü"}' }] },
    ],
  })
  expect(result.errorSamples).toEqual([])
  expect(result.requests['/a']!.count).toBe(seen['/a'])
  expect(result.requests['/b']!.count).toBe(seen['/b'])
  expect(result.total.count).toBe(seen['/a'] + seen['/b'])
  expect(seen['/a'] / seen['/b']).toBeGreaterThan(1.5)
})

test('a wrong status and a closed connection are errors, and the run ends', async () => {
  const wrong = await serve((_request, response) => response.writeHead(500).end())
  const broken = await serve((request) => request.socket.destroy())
  for (const url of [wrong, broken]) {
    const result = await generate({ url, connections: 4, duration: 60_000, requests: [get('/')] })
    expect(result.total.count).toBe(0)
    expect(result.errors).toBeGreaterThanOrEqual(100)
  }
})

test('a server that closes after each answer is no error', async () => {
  const url = await serve((_request, response) => response.writeHead(200, { connection: 'close' }).end('x'))
  const result = await generate({ url, connections: 2, duration: 100, requests: [get('/')] })
  expect(result.errorSamples).toEqual([])
  expect(result.total.count).toBeGreaterThan(2)
})

test('what is sent in the lead-in is in no time and no count', async () => {
  let asked = 0
  const url = await serve((_request, response) => {
    // Slow at first, as a new process is.
    setTimeout(() => response.end('ok'), asked++ < 10 ? 60 : 0)
  })
  const load = { url, connections: 20, duration: 200, rate: 100, requests: [get('/')] }
  const result = await generate({ ...load, leadIn: 100 })
  expect(result).toMatchObject({ errors: 0, uncounted: 10, total: { count: 20 } })
  expect(result.generator.schedule?.due).toBe(20)
  expect(result.total.latency.max).toBeLessThan(60)
})

test('with a rate, the requests that still wait at the end are sent, and their wait is in the latency', async () => {
  // Nothing is answered for the first 500 ms, with 4 connections and 20,000 requests a second.
  const begin = Date.now()
  let seen = 0
  const url = await serve((_request, response) => {
    seen++
    setTimeout(() => response.end('x'), Math.max(0, begin + 500 - Date.now()))
  })
  const result = await generate({
    url,
    connections: 4,
    duration: 500,
    rate: 20_000,
    drain: 60_000,
    requests: [get('/')],
  })
  expect(result.errorSamples).toEqual([])
  expect(seen).toBe(10_000)
  expect(result.total.count).toBe(10_000)
  const { due, behind, unsent } = result.generator.schedule!
  expect({ due, unsent }).toEqual({ due: 10_000, unsent: 0 })
  expect(behind).toBeGreaterThan(1_000)
  // The last ones were due at 500 ms and waited for thousands before them.
  expect(result.total.latency.max).toBeGreaterThan(300)
  expect(problemsOf(result).join()).toContain('The rate was not held')
}, 90_000)

test('a server that is too slow is told from a generator that is', async () => {
  // One connection and 40 ms for each answer: 25 in a second, and 50 are asked for.
  const url = await serve((_request, response) => void setTimeout(() => response.end('x'), 40))
  const load = { url, connections: 1, duration: 1000, rate: 50, drain: 100, requests: [get('/')] }
  const slow = await generate(load)
  expect(slow.errors).toBe(0)
  expect(slow.generator.schedule!.unsent).toBeGreaterThan(0)
  expect(slow.generator.busy).toBeLessThan(0.9)
  expect(problemsOf(slow).join()).toContain('not held by the server')
}, 30_000)

test('a generator that was blocked says so, and the result does not count', async () => {
  const url = await serve((_request, response) => response.end('x'))
  setTimeout(() => {
    for (const end = performance.now() + 300; performance.now() < end; );
  }, 200)
  const result = await generate({ url, connections: 64, duration: 1000, rate: 200, requests: [get('/')] })
  expect(result.errors).toBe(0)
  expect(result.total.count).toBe(200)
  const { late } = result.generator.schedule!
  expect(late.max).toBeGreaterThan(200)
  expect(late.p99).toBeGreaterThan(200)
  expect(result.generator.busy).toBeGreaterThan(0.25)
  expect(problemsOf(result)[0]).toContain('The load generator was the limit')
}, 30_000)

test('a long backlog costs no more for each request than a short one', () => {
  const queue = new Fifo<number>()
  // A backlog of 200,000 that stays: with `shift()` of an array this takes many seconds.
  const backlog = 200_000
  for (let i = 0; i < backlog; i++) queue.push(i)
  const start = performance.now()
  let wrong = 0
  for (let i = 0; i < 300_000; i++) {
    queue.push(backlog + i)
    if (queue.shift() !== i) wrong++
  }
  expect(wrong).toBe(0)
  expect(queue.length).toBe(backlog)
  expect(performance.now() - start).toBeLessThan(2_000)
  queue.clear()
  expect(queue.shift()).toBeUndefined()
  queue.push(7)
  expect([queue.shift(), queue.shift(), queue.length]).toEqual([7, undefined, 0])
})

test('a round with a job that failed for good does not count', () => {
  const cost = {
    cpu: 1,
    rss: 1,
    heapUsed: 1,
    eventLoopDelay: { mean: 0, p99: 0, max: 0 },
    utilization: 0,
    counters: {},
  }
  const total = summary([1, 2], 1000)
  const load = { duration: 1000, total, requests: {}, errors: 0, errorSamples: [], generator: { busy: 0.1 } }
  const round = { load, atEnd: cost, cost }
  expect(problemsOfRound(round)).toEqual([])
  expect(problemsOfRound({ ...round, failedJobs: 2 })).toEqual(['2 jobs failed for good'])
  expect(problemsOfRound({ ...round, load: { ...load, errors: 1, errorSamples: ['/: 500'] } })).toEqual([
    '1 errors, such as /: 500',
  ])
})

// A process has to start, which takes seconds on a busy machine. How much it sends is not looked at.
test('runs in a process of its own, and its failure is the error', async () => {
  const url = await serve((_request, response) => response.end('x'))
  const result = await runLoad({ url, connections: 2, duration: 200, requests: [get('/')] })
  expect(result.errorSamples).toEqual([])
  expect(result.total.count).toBeGreaterThan(0)
  await expect(runLoad({ url, connections: 2, duration: 200, requests: [] })).rejects.toThrow('no request')
}, 120_000)

test('percentiles, medians and the random numbers', () => {
  const { latency, rps } = summary(
    Array.from({ length: 100 }, (_, i) => 100 - i),
    1000,
  )
  expect(latency).toEqual({ mean: 50.5, p50: 50, p95: 95, p99: 99, max: 100 })
  expect(rps).toBe(100)
  expect(valueFrom([3, 1, 2])).toEqual({ median: 2, min: 1, max: 3 })
  expect(valueFrom([4, 1, 2, 3])).toEqual({ median: 2.5, min: 1, max: 4 })
  const [a, b] = [random(7), random(7)]
  expect([a(), a(), a()]).toEqual([b(), b(), b()])
})

test('a profile is shared out by file, and a built-in function belongs to its caller', () => {
  const node = (id: number, functionName: string, url: string, children: number[] = []) => ({
    id,
    callFrame: { functionName, url, lineNumber: 0 },
    children,
  })
  const profile: CpuProfile = {
    nodes: [
      node(1, '(root)', '', [2, 3, 5, 6, 7]),
      node(2, '(idle)', ''),
      node(3, 'read', 'file:///D:/app/node_modules/.pnpm/pg%408/node_modules/pg-protocol/parser.js', [4]),
      node(4, 'parse', ''),
      node(5, 'handler', 'file:///D:/app/dist/app.js'),
      node(6, '(garbage collector)', ''),
      node(7, 'post', 'node:inspector'),
    ],
    samples: [2, 3, 4, 5, 6, 7],
    timeDeltas: [1000, 10, 30, 40, 20, 500],
  }
  const { groups, functions } = sharesOf(profile, [
    { name: 'Hino', path: /\/dist\// },
    { name: 'driver', packages: /^pg/ },
  ])
  expect(groups).toEqual([
    { name: 'driver', share: 40 },
    { name: 'Hino', share: 40 },
    { name: '(garbage collector)', share: 20 },
  ])
  expect(functions[0]).toEqual({ name: 'handler', at: 'D:/app/dist/app.js:1', share: 40, group: 'Hino' })
})

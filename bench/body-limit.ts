// What the body limit costs a request that does not say its length, next to the same request that
// does: `pnpm exec tsx bench/body-limit.ts`, about a minute. The server is a process of its own and
// reports its CPU time, which other work on the computer disturbs less than the clock.

import { fork } from 'node:child_process'
import { connect as connectHttp2, createServer as createHttp2Server } from 'node:http2'
import { type AddressInfo, connect } from 'node:net'
import { serve } from '@hono/node-server'
import { BodyLimit, Controller, createApp, type Input, Post } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'

const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 15)
const MS = Number(process.env.BENCH_MS ?? 220)
const PORT = Number(process.env.BENCH_PORT ?? 56700)
const CONNECTIONS = 20

const createNote = { body: z.object({ text: z.string(), tags: z.array(z.string()) }) }

@Controller()
class BenchController {
  @Post('schema', createNote)
  schema({ body }: Input<typeof createNote>) {
    return { tags: body.tags.length }
  }

  @Post('json')
  async json(_input: Input, c: Context) {
    return { tags: (await c.req.json<{ tags: string[] }>()).tags.length }
  }

  @Post('stream')
  async stream(_input: Input, c: Context) {
    let size = 0
    for await (const chunk of c.req.raw.body as unknown as AsyncIterable<Uint8Array>) size += chunk.length
    return { size }
  }

  /** The floor: nothing counts the body. */
  @Post('unlimited', createNote)
  @BodyLimit(false)
  unlimited({ body }: Input<typeof createNote>) {
    return { tags: body.tags.length }
  }

  /** What reads the web stream of the request itself and counts it, with no stream in between, costs. */
  @Post('reader')
  @BodyLimit(false)
  async reader(_input: Input, c: Context) {
    const chunks: Uint8Array[] = []
    let size = 0
    const reader = c.req.raw.body!.getReader()
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength
      if (size > 1024 * 1024) throw new Error('too large')
      chunks.push(part.value)
    }
    const text = new TextDecoder().decode(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks))
    return { tags: createNote.body.parse(JSON.parse(text)).tags.length }
  }
}

const SMALL = '{"text":"hello","tags":["a","b"]}'
const LARGE = JSON.stringify({ text: 'x'.repeat(200_000), tags: ['a', 'b'] })

type Kind = 'http1' | 'http2' | 'in-process'
/** The first case of a group is what the others are compared with. */
type Case = { group: string; name: string; kind: Kind; path: string; body: string; length: boolean }
const cases: Case[] = [
  ...(['schema', 'json', 'stream'] as const).flatMap((path) => [
    {
      group: `HTTP/1 ${path}`,
      name: 'with a length',
      kind: 'http1' as const,
      path,
      body: SMALL,
      length: true,
    },
    { group: `HTTP/1 ${path}`, name: 'chunked', kind: 'http1' as const, path, body: SMALL, length: false },
  ]),
  {
    group: 'HTTP/1 schema',
    name: 'chunked, no limit',
    kind: 'http1',
    path: 'unlimited',
    body: SMALL,
    length: false,
  },
  {
    group: 'HTTP/1 schema',
    name: 'chunked, own reader',
    kind: 'http1',
    path: 'reader',
    body: SMALL,
    length: false,
  },
  { group: 'HTTP/1 200 KB', name: 'with a length', kind: 'http1', path: 'schema', body: LARGE, length: true },
  { group: 'HTTP/1 200 KB', name: 'chunked', kind: 'http1', path: 'schema', body: LARGE, length: false },
  { group: 'HTTP/2 schema', name: 'with a length', kind: 'http2', path: 'schema', body: SMALL, length: true },
  { group: 'HTTP/2 schema', name: 'without', kind: 'http2', path: 'schema', body: SMALL, length: false },
  {
    group: 'in-process schema',
    name: 'with a length',
    kind: 'in-process',
    path: 'schema',
    body: SMALL,
    length: true,
  },
  {
    group: 'in-process schema',
    name: 'without',
    kind: 'in-process',
    path: 'schema',
    body: SMALL,
    length: false,
  },
  {
    group: 'in-process schema',
    name: 'without, no limit',
    kind: 'in-process',
    path: 'unlimited',
    body: SMALL,
    length: false,
  },
  {
    group: 'in-process schema',
    name: 'without, own reader',
    kind: 'in-process',
    path: 'reader',
    body: SMALL,
    length: false,
  },
]

// Those of a group right after another.
cases.sort((a, b) => a.group.localeCompare(b.group))

if (process.send) await server()
else await load()

/** The server: answers over HTTP, says how much CPU it used, and runs the cases in-process. */
async function server(): Promise<void> {
  const app = await createApp({ controllers: [BenchController], logger: false })
  serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' })
  const http2 = serve({
    fetch: app.fetch,
    port: PORT + 1,
    hostname: '127.0.0.1',
    createServer: createHttp2Server,
  })
  if (!http2.listening) await new Promise((resolve) => http2.once('listening', resolve))
  process.on('message', async (message: { run?: Case }) => {
    const { run } = message
    if (!run) return process.send!({ cpu: process.cpuUsage() })
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (run.length) headers['content-length'] = String(run.body.length)
    const before = process.cpuUsage()
    const end = performance.now() + MS
    let requests = 0
    while (performance.now() < end) {
      const init = { method: 'POST', headers, body: run.body }
      const answer = await app.fetch(new Request(`http://localhost/${run.path}`, init))
      if (answer.status !== 201) throw new Error(`${run.path}: ${answer.status}`)
      requests++
    }
    process.send!({ requests, cpu: process.cpuUsage(before) })
  })
  process.send!({ port: (http2.address() as AddressInfo).port })
}

async function load(): Promise<void> {
  const child = fork(import.meta.filename, { execArgv: process.execArgv })
  child.on('exit', (code) => process.exit(code ?? 1))
  type Answer = { requests: number; cpu: NodeJS.CpuUsage }
  const next = () => new Promise<Answer>((resolve) => child.once('message', resolve as () => void))
  const ask = (message: object) => {
    const answer = next()
    child.send(message)
    return answer
  }
  await next()

  /** The microseconds of CPU time that the server used for each request. */
  const measure = async (run: Case): Promise<number> => {
    if (run.kind === 'in-process') {
      const { requests, cpu } = await ask({ run })
      return (cpu.user + cpu.system) / requests
    }
    const before = (await ask({})).cpu
    const requests = await (run.kind === 'http1' ? http1(run) : http2(run))
    const after = (await ask({})).cpu
    return (after.user + after.system - before.user - before.system) / requests
  }

  const results = new Map<Case, number[]>(cases.map((run) => [run, []]))
  for (const run of cases) await measure(run) // warm up
  for (let round = 0; round < ROUNDS; round++) {
    // There and back, so that what changes with time affects all of them equally.
    for (const run of round % 2 ? [...cases].reverse() : cases) results.get(run)!.push(await measure(run))
  }
  child.removeAllListeners('exit')
  child.kill()

  const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
  console.log(
    `CPU time per request in microseconds, median of ${ROUNDS} rounds (the middle half of them), and next to\n` +
      'the first of the group: the median of what each round says, since both ran right after another\n',
  )
  const quarters = (values: number[], digits: number) => {
    const sorted = [...values].sort((a, b) => a - b)
    const at = (part: number) => sorted[Math.floor((sorted.length - 1) * part)]!.toFixed(digits)
    return `(${at(0.25)} to ${at(0.75)})`
  }
  for (const group of new Set(cases.map((run) => run.group))) {
    const runs = cases.filter((run) => run.group === group)
    const base = results.get(runs[0]!)!
    for (const run of runs) {
      const values = results.get(run)!
      const ratios = values.map((value, round) => (value / base[round]!) * 100)
      console.log(
        `${group.padEnd(19)}${run.name.padEnd(21)}${median(values).toFixed(1).padStart(7)} ${quarters(values, 0).padEnd(14)}${median(ratios).toFixed(0).padStart(5)}% ${quarters(ratios, 0)}`,
      )
    }
  }
  process.exit(0)
}

/** Requests over connections of their own, one after another on each, until the time is over. */
async function http1(run: Case): Promise<number> {
  const size = Buffer.byteLength(run.body)
  const message = Buffer.from(
    `POST /${run.path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
      (run.length
        ? `Content-Length: ${size}\r\n\r\n${run.body}`
        : `Transfer-Encoding: chunked\r\n\r\n${size.toString(16)}\r\n${run.body}\r\n0\r\n\r\n`),
  )
  const end = performance.now() + MS
  let requests = 0
  const one = () =>
    new Promise<void>((resolve, reject) => {
      let answer = ''
      const socket = connect(PORT, '127.0.0.1', () => socket.write(message))
      socket.setNoDelay(true)
      socket.on('error', reject)
      socket.on('close', () => resolve())
      socket.on('data', (data) => {
        answer += data.toString('latin1')
        const head = answer.indexOf('\r\n\r\n')
        if (head < 0) return
        if (!answer.startsWith('HTTP/1.1 201')) return reject(new Error(answer))
        const length = Number(/content-length: (\d+)/i.exec(answer)![1])
        if (answer.length < head + 4 + length) return
        answer = ''
        requests++
        if (performance.now() < end) socket.write(message)
        else socket.destroy()
      })
    })
  await Promise.all(Array.from({ length: CONNECTIONS }, one))
  return requests
}

async function http2(run: Case): Promise<number> {
  const client = connectHttp2(`http://127.0.0.1:${PORT + 1}`)
  const headers: Record<string, string> = {
    ':method': 'POST',
    ':path': `/${run.path}`,
    'content-type': 'application/json',
  }
  if (run.length) headers['content-length'] = String(run.body.length)
  const end = performance.now() + MS
  let requests = 0
  const send = () =>
    new Promise<void>((resolve, reject) => {
      const request = client.request(headers)
      request.on('response', (answer) => {
        if (answer[':status'] !== 201) reject(new Error(`${run.path}: ${answer[':status']}`))
      })
      request.on('error', reject)
      request.on('close', resolve)
      request.resume()
      request.end(run.body)
    })
  const one = async () => {
    for (; performance.now() < end; requests++) await send()
  }
  await Promise.all(Array.from({ length: CONNECTIONS }, one))
  client.close()
  return requests
}

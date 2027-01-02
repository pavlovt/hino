// A Hino application on workerd, the runtime of Cloudflare Workers: `pnpm test:workers`. It is not in
// `pnpm test`, for it starts a runtime of its own for some seconds.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startWorkers } from './harness.js'

const REFUSED = {
  schedule: /jobs with @Interval or @Timeout: Jobs\.often,/,
  queue: /consumers \(@Consume\) of: mails/,
  sockets: /WebSockets \(@Socket\) at: \/chat/,
  events: /events\(\{ transport \}\)/,
  locks: /the locks of locks\(\) are in memory/,
}

let workers: Awaited<ReturnType<typeof startWorkers>>
const fetchOf = (name: string): typeof fetch => workers.server.getWorker(name).fetch as never
const get = (path: string, init?: RequestInit) => fetchOf('main')(`http://app.test${path}`, init)
const lines = (message: string) => workers.logs().filter((line) => line.message === message)

/** The logs come from another process. */
const logged = (message: string, times = 1) =>
  vi.waitFor(
    () => {
      expect(lines(message)).toHaveLength(times)
      return lines(message)
    },
    { timeout: 10_000, interval: 50 },
  )

beforeAll(async () => {
  workers = await startWorkers(['main', 'jobs', 'warned', 'flaky', ...Object.keys(REFUSED)])
}, 90_000)
afterAll(() => workers?.stop())
beforeEach(() => workers.server.clearLogs())

describe('boot', () => {
  it('makes the app once, for requests that come at the same time', async () => {
    const answers = await Promise.all(Array.from({ length: 5 }, () => get('/about').then((r) => r.json())))
    expect(answers.map(({ made }: any) => made)).toEqual([1, 1, 1, 1, 1])
  })

  it('fails the requests that waited for a failed boot, and tries again with the next', async () => {
    const ask = () => fetchOf('flaky')('http://app.test/boots')
    const first = await Promise.allSettled([ask(), ask()])
    const reasons = first.map((result) => result.status === 'rejected' && String(result.reason))
    expect(reasons).toEqual(Array(2).fill(expect.stringContaining('The first boot fails')))
    const next = await Promise.all([ask(), ask()])
    expect(await Promise.all(next.map((response) => response.json()))).toEqual([{ boots: 2 }, { boots: 2 }])
  })

  it.each(Object.entries(REFUSED))('refuses %s', async (name, message) => {
    // The harness throws what the Worker threw. A client gets Cloudflare's page for an error, without it.
    await expect(fetchOf(name)('http://app.test/')).rejects.toThrow(message)
  })

  it('warns of what works less well', async () => {
    const response = await fetchOf('warned')('http://app.test/')
    expect(response.status).toBe(200)
    await vi.waitFor(() => {
      const warnings = workers.logs().filter((line) => line.level === 'warn')
      expect(warnings.map((line) => String(line.message))).toEqual([
        expect.stringMatching(/The rate limit counts in memory.*protects nothing/),
        expect.stringContaining('Jobs that are added here are lost'),
        expect.stringMatching(/`start` of these plugins was not called: mine\./),
        expect.stringMatching(/onApplicationShutdown\(\) is not called: Pool\./),
      ])
    })
  })
})

describe('bindings', () => {
  it('gives them to inject() and createConfig()', async () => {
    const about = await get('/about', { headers: { 'cf-connecting-ip': '203.0.113.7' } }).then((r) =>
      r.json(),
    )
    expect(about).toMatchObject({ limits: 'few', case: 'main', waits: 'function', address: '203.0.113.7' })
  })

  it('takes a service binding for a provider, and does not call its hooks', async () => {
    expect(await get('/other').then((r) => r.json())).toEqual({ status: 200 })
    expect(await get('/health').then((r) => r.json())).toEqual({ status: 'ok', checks: {} })
  })
})

describe('a request', () => {
  const post = (path: string, body: unknown, headers = {}) =>
    get(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers },
    })

  it('is validated, answered and logged with its id, and what it left running ends', async () => {
    const bad = await post('/notes/1', { text: 'x' })
    expect(bad.status).toBe(400)
    expect(bad.headers.get('content-type')).toContain('application/problem+json')

    const good = await post('/notes/1', { text: 'hello' }, { 'x-request-id': 'req-1' })
    expect(good.status).toBe(201)
    // The listener takes a second, and nobody waited for it.
    expect(lines('Note indexed')).toEqual([])
    expect(await logged('Note added')).toMatchObject([{ id: '1', requestId: 'req-1' }])
    expect(await logged('Note indexed')).toMatchObject([{ id: '1', requestId: 'req-1' }])
    expect(await get('/notes/1').then((r) => r.json())).toEqual({ text: 'hello' })
  })

  it('asks the guard', async () => {
    expect((await get('/secret')).status).toBe(403)
    expect((await get('/secret', { headers: { authorization: 'Bearer a-long-token' } })).status).toBe(200)
  })

  it('hides what an error says, and logs it', async () => {
    const response = await get('/broken')
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('10.0.0.1')
    await vi.waitFor(() => expect(JSON.stringify(workers.logs())).toContain('It broke at 10.0.0.1'))
  })

  it('has an OpenAPI document', async () => {
    const document: any = await get('/openapi.json').then((r) => r.json())
    expect(Object.keys(document.paths)).toContain('/notes/{id}')
  })

  it('may not use the connection of another, and the log says what to do', async () => {
    expect(await get('/kept').then((r) => r.json())).toEqual({ answer: 'echo kept' })
    expect((await get('/kept')).status).toBe(500)
    await vi.waitFor(() => {
      const hints = workers.logs().filter((line) => String(line.message).includes('Scope.REQUEST'))
      expect(hints).toHaveLength(1)
    })
  })

  it('opens and closes its own', async () => {
    for (let i = 0; i < 3; i++) {
      expect(await get('/own').then((r) => r.json())).toEqual({ answer: 'echo own' })
    }
    await logged('Connection closed', 3)
  })
})

describe('streams', () => {
  it('sends events as they come, and ends when the client leaves', async () => {
    const leave = new AbortController()
    // A connection of its own: what the harness sends goes through one that stays open.
    const { url } = await workers.server.listen()
    const response = await fetch(new URL('/ticks', url), { signal: leave.signal })
    const reader = response.body!.getReader()
    const seen: number[] = []
    while (seen.length < 4) {
      const { value } = await reader.read()
      for (const _ of new TextDecoder().decode(value).matchAll(/"tick"/g)) seen.push(performance.now())
    }
    expect(seen[3]! - seen[0]!).toBeGreaterThan(90)
    leave.abort()
    expect(await logged('Ticks ended')).toMatchObject([{ aborted: true }])
  })

  it('reads an upload as it arrives, up to the limit', async () => {
    const send = (size: number) => {
      const form = new FormData()
      form.set('file', new File([new Uint8Array(size)], 'a.bin'))
      // Written out here: the harness has a `FormData` class of its own.
      const { body, headers } = new Response(form)
      return get('/upload', { method: 'POST', body, headers, duplex: 'half' } as RequestInit)
    }
    // A refusal comes before the body is read to its end. The connection then closes under a client that
    // is still writing, which now and then fails the write before the answer is read: ask again. With the
    // length over `@BodyLimit` nothing at all is read, and it was seen about once in 60 requests.
    const refused = async (size: number) => {
      for (let tries = 1; ; tries++) {
        try {
          return (await send(size)).status
        } catch (error) {
          const code = (error as { cause?: { code?: string } }).cause?.code ?? ''
          if (tries === 5 || !['ECANCELED', 'ECONNRESET', 'EPIPE'].includes(code)) throw error
        }
      }
    }
    expect(await send(2_000_000).then((r) => r.json())).toEqual({
      parts: [{ name: 'file', size: 2_000_000 }],
    })
    expect(await refused(2_800_000)).toBe(413)
    expect(await refused(3_200_000)).toBe(413)
  })

  it('stops a body without a length at the limit', async () => {
    const body = (chunks: number) =>
      new ReadableStream({
        pull(controller) {
          if (chunks-- > 0) controller.enqueue(new Uint8Array(20_000))
          else controller.close()
        },
      })
    const send = (chunks: number) =>
      get('/raw', { method: 'POST', body: body(chunks), duplex: 'half' } as RequestInit)
    expect(await send(4).then((r) => r.json())).toEqual({ size: 80_000 })
    expect((await send(10)).status).toBe(413)
  })
})

describe('Cron Triggers', () => {
  const trigger = (cron: string) =>
    workers.server
      .getWorker('jobs')
      .scheduled({
        cron,
        scheduledTime: new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 - 75_600_000),
      })

  it('run every job with the expression, once for each time', async () => {
    expect(await trigger('*/5 * * * *')).toMatchObject({ outcome: 'ok' })
    await logged('Ran often')
    await logged('Ran often too')
    // Cloudflare calls twice for one time: the job with `lock` runs once.
    await trigger('*/5 * * * *')
    await logged('Ran often too', 2)
    expect(lines('Ran often')).toHaveLength(1)
  })

  it('fail when a job fails, or when no job has the expression', async () => {
    const failed = await trigger('0 3 * * mon-fri')
    expect(failed).toMatchObject({ outcome: 'exception', noRetry: true })
    await logged('Scheduled job failed')
    expect(await trigger('0 0 1 * *')).toMatchObject({ outcome: 'exception' })
  })
})

describe('Cloudflare Queues', () => {
  const add = (path: string) =>
    fetchOf('jobs')(`http://app.test/jobs/${path}`, { method: 'POST' }).then((r) => r.text())

  it('bring a job with its headers, and one of an id that waits once', async () => {
    const [first, second] = await Promise.all([add('works?id=order-1'), add('works?id=order-1')])
    expect(JSON.parse(first)).toEqual({ id: 'order-1' })
    expect(second).toBe(first)
    expect(await logged('Job works')).toMatchObject([{ id: 'order-1', attempt: 1 }])
    expect(await logged('Traced')).toMatchObject([{ trace: 'abc' }])
    // Over, so the id is free.
    await vi.waitFor(
      async () => {
        await add('works?id=order-1')
        expect(lines('Job works').length).toBeGreaterThan(1)
      },
      { timeout: 10_000, interval: 200 },
    )
  })

  it('wait for a delay, and between two attempts', async () => {
    await Promise.all([add('later?delay=2000'), add('recovers')])
    const [later] = await logged('Job later')
    expect(later!.after).toBeGreaterThanOrEqual(1900)
    const tries = await logged('Job recovers', 2)
    expect(tries.map(({ attempt }) => attempt)).toEqual([1, 2])
    expect(Number(tries[1]!.after) - Number(tries[0]!.after)).toBeGreaterThanOrEqual(900)
    expect(lines('Job failed for good')).toEqual([])
  })

  it('end a job that fails for good, and say so', async () => {
    await add('hopeless?id=no-hope')
    expect(await logged('Job failed for good')).toMatchObject([{ id: 'no-hope', attempt: 1 }])
    expect(await logged('Failed job kept')).toMatchObject([
      {
        copy: {
          job: { queue: 'work', id: 'no-hope', payload: { kind: 'hopeless' }, attempt: 1, attempts: 3 },
          error: 'UnrecoverableJobError: It never works',
        },
      },
    ])
    workers.server.clearLogs()
    await add('fails?id=three')
    expect(await logged('Job failed for good')).toMatchObject([{ id: 'three', attempt: 3 }])
    expect(lines('Job fails')).toHaveLength(3)
  })

  it('carry mail, and leave what is not theirs', async () => {
    await Promise.all([add('mail'), add('foreign')])
    expect(await logged('Mail sent')).toMatchObject([{ to: 'ada@example.com' }])
    await vi.waitFor(
      () => expect(lines('A message came that no queue of Hino has sent').length).toBeGreaterThan(0),
      { timeout: 10_000 },
    )
  })
})

describe('@Idempotent()', () => {
  // That a client which leaves does not stop the work is in worker.test.ts: here none can leave.
  it('gives the first answer to the same request again', async () => {
    const pay = () => get('/pay', { method: 'POST', headers: { 'idempotency-key': '"one"' } })
    const first = await pay()
    expect(first.status).toBe(201)
    // Read before the next request, for undici may let go of a body that nobody reads.
    const answer = await first.json()
    expect(await (await pay()).json()).toEqual(answer)
    expect(await logged('Paid')).toHaveLength(1)
  })
})

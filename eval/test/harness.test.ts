// The harness, against a server that stands in for the API. No call leaves this machine.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Claude, ModelError, Replay } from '../src/api.js'
import { type Docs, pageName, readDocs } from '../src/docs.js'
import type { Verdict } from '../src/grade.js'
import { Budget, costOf, priceOf, spentIn, worstCase } from '../src/price.js'
import { dryRun, summary } from '../src/report.js'
import { DEFAULTS, extractProgram, type Options, run } from '../src/run.js'
import type { Task } from '../src/task.js'

const KEY = 'sk-test-0123456789'
const MODEL = 'claude-sonnet-5-6'

type Reply = {
  content?: object[]
  stop?: string
  status?: number
  usage?: object
  /** The connection is lost after the first bytes. */
  lost?: boolean
  wait?: Promise<unknown>
}
let server: Server
let replies: Reply[]
let requests: { body: any; headers: IncomingHttpHeaders }[]
let out: string
let base: string

const text = (text: string) => ({ type: 'text', text })
const program = (code = 'one') => ({ content: [text(`Here:\n\`\`\`ts\n${code}\n\`\`\``)] })
const usage = {
  input_tokens: 100,
  output_tokens: 1_000,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
}
const COST = (100 * 2 + 1_000 * 10) / 1e6

/** The answer as the events that the API streams. */
function* events({ content = [], stop = 'end_turn', usage: used = usage }: Reply) {
  const { output_tokens, ...input } = { ...usage, ...used }
  const message = {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content: [],
    stop_reason: null,
  }
  yield {
    type: 'message_start',
    message: { ...message, stop_sequence: null, usage: { ...input, output_tokens: 1 } },
  }
  for (const [index, block] of (content as any[]).entries()) {
    if (block.type === 'text') {
      yield { type: 'content_block_start', index, content_block: { ...block, text: '' } }
      yield { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }
    } else if (block.type === 'thinking') {
      yield {
        type: 'content_block_start',
        index,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      }
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'thinking_delta', thinking: block.thinking },
      }
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'signature_delta', signature: block.signature },
      }
    } else {
      yield { type: 'content_block_start', index, content_block: { ...block, input: {} } }
      const partial_json = JSON.stringify(block.input)
      yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } }
    }
    yield { type: 'content_block_stop', index }
  }
  yield { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens } }
  yield { type: 'message_stop' }
}

beforeEach(async () => {
  replies = []
  requests = []
  out = mkdtempSync(join(tmpdir(), 'hino-eval-test-'))
  server = createServer(async (request, response) => {
    let body = ''
    for await (const part of request) body += part
    requests.push({ body: JSON.parse(body), headers: request.headers })
    const reply = replies.shift() ?? { status: 400 }
    await reply.wait
    if (reply.status) {
      response.writeHead(reply.status, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ type: 'error', error: { type: 'some_error', message: `no: ${KEY}` } }))
      return
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const event of events(reply)) {
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      if (reply.lost) {
        setTimeout(() => response.destroy(), 20)
        return
      }
    }
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  vi.unstubAllEnvs()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  rmSync(out, { recursive: true, force: true })
})

const docs: Docs = {
  prompt: 'THE INDEX',
  pages: new Map([
    ['cache', 'ABOUT THE CACHE'],
    ['queues', 'ABOUT QUEUES'],
  ]),
}
const task = (id: string) => ({ id, prompt: `DO ${id}`, hidden: { level: 'easy' }, solution: '' }) as Task
const passed: Verdict = { outcome: 'passed', codes: [], notes: [] }

function start(more: Partial<Options> & { verdicts?: Verdict[]; rounds?: number } = {}) {
  const { verdicts = [], rounds = 3, ...options } = more
  return run({
    settings: { ...DEFAULTS, models: [MODEL], maxPages: 2, maxTurns: 5, rounds },
    tasks: [task('t1')],
    docs,
    model: new Claude(KEY, { baseURL: base, backoff: 1, retries: 2 }),
    grade: async () => verdicts.shift() ?? passed,
    maxUsd: 100,
    out: join(out, 'run'),
    parallel: 1,
    ...options,
  })
}
const allFiles = () =>
  readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))

test('pages are read, and the conversation goes back as it came', async () => {
  const thinking = { type: 'thinking', thinking: 'hm', signature: 'signed' }
  const use = (id: string, name: string) => ({ type: 'tool_use', id, name: 'read_page', input: { name } })
  const first = [thinking, use('a', 'docs/cache.md#tags'), use('b', 'nothing')]
  replies = [
    { content: first, stop: 'tool_use' },
    { content: [use('c', 'queues'), use('d', 'cache')], stop: 'tool_use' },
    program(),
  ]
  const { results, spent } = await start()

  expect(results[0]).toMatchObject({ passed_first: true, passed: true, measured: true })
  expect(results[0]!.pages).toEqual([
    { name: 'cache', attempt: 1, found: true },
    { name: 'nothing', attempt: 1, found: false },
    { name: 'queues', attempt: 1, found: true },
  ])
  expect(results[0]!.attempts[0]).toMatchObject({ turns: 3, program: 'one\n' })
  expect(spent).toBeCloseTo(3 * COST, 10)

  const [one, two, three] = requests.map(({ body }) => body)
  expect(one).toMatchObject({
    model: MODEL,
    stream: true,
    output_config: { effort: 'medium' },
    cache_control: { type: 'ephemeral' },
    system: [{ cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: 'DO t1' }],
  })
  expect(one.system[0].text).toContain('at most 2 pages')
  for (const name of ['temperature', 'top_p', 'top_k', 'thinking']) expect(one).not.toHaveProperty(name)
  expect(two.messages[1]).toEqual({ role: 'assistant', content: first })
  expect(two.messages[2].content).toMatchObject([
    { tool_use_id: 'a', content: 'ABOUT THE CACHE' },
    { tool_use_id: 'b', is_error: true },
  ])
  expect(three.messages.slice(0, 3)).toEqual(two.messages)
  expect(three.messages[4].content[1]).toMatchObject({
    is_error: true,
    content: expect.stringContaining('the most'),
  })
})

test('compile and boot errors go back, failed tests do not', async () => {
  replies = [program('one'), program('two'), program('three'), program('four')]
  const verdicts: Verdict[] = [
    { outcome: 'compile_error', codes: ['TS1'], notes: [], feedback: 'error TS1' },
    { outcome: 'boot_error', codes: [], notes: [], feedback: 'did not start' },
    { outcome: 'tests_failed', codes: [], notes: ['SECRET TEST NAME'] },
  ]
  const { results } = await start({ verdicts })
  expect(results[0]!.attempts.map(({ outcome }) => outcome)).toEqual([
    'compile_error',
    'boot_error',
    'tests_failed',
  ])
  expect(results[0]).toMatchObject({ passed: false, measured: true })
  expect(requests).toHaveLength(3)
  expect(JSON.stringify(requests[2]!.body.messages)).toMatch(/error TS1.*did not start/)
  expect(JSON.stringify(requests)).not.toContain('SECRET')
})

test('an answer that says `tool_use` and asks for no page is the answer', async () => {
  replies = [{ ...program('one'), stop: 'tool_use' }]
  const { results } = await start({ verdicts: [{ outcome: 'passed', codes: [], notes: [] }] })
  expect(results[0]).toMatchObject({ passed: true, measured: true })
  expect(requests).toHaveLength(1)
})

test('there are no more rounds and turns than allowed', async () => {
  const broken: Verdict = { outcome: 'compile_error', codes: [], notes: [], feedback: 'error' }
  replies = [program(), program(), program()]
  expect((await start({ verdicts: [broken, broken, broken], rounds: 1 })).results[0]!.attempts).toHaveLength(
    2,
  )

  const read = {
    content: [{ type: 'tool_use', id: 'a', name: 'read_page', input: { name: 'cache' } }],
    stop: 'tool_use',
  }
  replies = Array.from({ length: 9 }, () => read)
  requests = []
  const { results } = await start({ out: join(out, 'two') })
  expect(results[0]!.attempts[0]!.outcome).toBe('turn_limit')
  expect(requests).toHaveLength(5)
  expect(JSON.stringify(requests[4]!.body.messages.at(-1))).toContain('one turn left')
})

test.each(['refusal', 'max_tokens', 'model_context_window_exceeded'])(
  'an answer that stopped for %s is not graded',
  async (stop) => {
    replies = [{ content: stop === 'refusal' ? [] : [text('```ts\nhalf')], stop }]
    const grade = vi.fn()
    const { results, spent } = await start({ grade })
    expect(results[0]).toMatchObject({ measured: true, passed: false, attempts: [{ outcome: stop }] })
    expect(grade).not.toHaveBeenCalled()
    expect(spent).toBeCloseTo(COST, 10)
  },
)

test('an answer that is lost on its way is charged in full and not sent again', async () => {
  replies = [{ ...program(), lost: true }]
  const { results, spent } = await start()
  expect(results[0]).toMatchObject({ measured: false, attempts: [{ outcome: 'api_error' }] })
  expect(requests).toHaveLength(1)
  const bytes = Buffer.byteLength(JSON.stringify(requests[0]!.body))
  expect(spent).toBeGreaterThan((32_000 * 10) / 1e6)
  expect(spent).toBeLessThanOrEqual(worstCase(priceOf(MODEL), bytes, 0, 32_000))
  expect(summary({ results, spent }, { ...DEFAULTS, models: [MODEL] }, [task('t1')])).toMatch(/api|API/)
})

test('a busy server is asked again, a refused key stops the run', async () => {
  replies = [{ status: 529 }, { status: 429 }, program()]
  expect((await start()).results[0]!.passed).toBe(true)

  replies = [{ status: 401 }]
  const { results, stopped, spent } = await start({ out: join(out, 'two'), tasks: [task('t1'), task('t2')] })
  expect([results, spent]).toEqual([[], 0])
  expect(stopped).toMatch(/401/)
  expect(
    summary({ results, spent, stopped: stopped! }, { ...DEFAULTS, models: [MODEL] }, [task('t1')]),
  ).toContain('INCOMPLETE')
})

test('the limit holds with several calls in flight', async () => {
  // Room for one call at its worst and a little: the others wait for it, and then go.
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  replies = [{ ...program(), wait }, program(), program()]
  const tasks = ['t1', 't2', 't3'].map(task)
  const running = start({ tasks, parallel: 3, maxUsd: 0.36 })
  await vi.waitFor(() => expect(requests).toHaveLength(1))
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(requests).toHaveLength(1)
  release()
  const done = await running
  expect(done.results.map(({ passed }) => passed)).toEqual([true, true, true])
  expect(done.spent).toBeCloseTo(3 * COST, 10)

  replies = Array.from({ length: 9 }, () => program())
  requests = []
  const cut = await start({ tasks, parallel: 3, maxUsd: 0.335, out: join(out, 'two') })
  expect(cut.stopped).toMatch(/limit of \$0.335/)
  expect(cut.spent).toBeLessThanOrEqual(0.335)
  expect(cut.results.length).toBeLessThan(3)
})

test('a budget counts what is held, and a ledger what was never settled', async () => {
  const ledger = join(out, 'calls.jsonl')
  const budget = new Budget(1, 0, ledger)
  const first = await budget.reserve(0.6, {})
  expect(await budget.reserve(1.1, {})).toBeUndefined()
  const second = budget.reserve(0.6, {})
  first!.settle(0.3)
  expect(await second).toBeDefined()
  expect(spentIn(readFileSync(ledger, 'utf8'))).toBeCloseTo(0.9)
  expect(spentIn(`${readFileSync(ledger, 'utf8')}{"call":"x","rese`)).toBeCloseTo(0.9)
})

test('a run is gone on with, and its answers are graded again without a call', async () => {
  const tasks = [task('t1'), task('t2')]
  replies = [program(), { status: 401 }]
  expect((await start({ tasks })).stopped).toBeDefined()
  await expect(start({ tasks })).rejects.toThrow('--resume')
  await expect(start({ tasks: [task('t1')], resume: true })).rejects.toThrow('other settings')

  requests = []
  replies = [program()]
  const { results, spent, stopped } = await start({ tasks, resume: true })
  expect([results.length, requests.length, stopped]).toEqual([2, 1, undefined])
  expect(spent).toBeCloseTo(2 * COST, 10)

  const again = await start({ tasks, model: new Replay(join(out, 'run/answers')), out: join(out, 'two') })
  expect(again.results.map(({ passed }) => passed)).toEqual([true, true])
  expect(requests).toHaveLength(1)
})

test('nothing but the key it was given is used, and the key is written nowhere', async () => {
  vi.stubEnv('ANTHROPIC_BASE_URL', 'http://127.0.0.1:9/elsewhere')
  vi.stubEnv('ANTHROPIC_API_KEY', 'sk-of-other-work')
  vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'token-of-other-work')
  vi.stubEnv('ANTHROPIC_CUSTOM_HEADERS', 'x-other-work: yes')
  const lines: string[] = []
  replies = [{ status: 400 }]
  const { stopped } = await start({ print: (line) => void lines.push(line) })
  expect(requests).toHaveLength(1)
  const headers = JSON.stringify(requests[0]!.headers)
  expect(headers).toContain(KEY)
  expect(headers).not.toMatch(/other-work/)
  // The server's message had the key in it.
  expect(stopped).toContain('[key]')
  expect([...allFiles(), ...lines, stopped].join('\n')).not.toContain(KEY)
  expect(process.env.ANTHROPIC_API_KEY).toBe('sk-of-other-work')

  // The address without an argument, whatever the environment says.
  const client = (new Claude(KEY) as unknown as { client: { baseURL: string; authToken: unknown } }).client
  expect([client.baseURL, client.authToken]).toEqual(['https://api.anthropic.com', null])
  expect(() => new Claude('')).toThrow('HINO_EVAL_API_KEY')
})

test('a model without a price is refused before a call', async () => {
  const settings = { ...DEFAULTS, models: ['claude-unknown'] }
  await expect(start({ settings } as Partial<Options>)).rejects.toThrow('no price')
  expect(requests).toEqual([])
})

test('a long prompt has its own price', () => {
  const haiku = priceOf('claude-haiku-5-5')
  const used = { input: 0, cacheWrite: 0, cacheRead: 100_000, output: 0 }
  expect(costOf(haiku, used)).toBeCloseTo(0.001)
  expect(costOf(haiku, { ...used, input: 1 })).toBeCloseTo(0.005, 5)
  expect(worstCase(haiku, 200_000, 0, 1_000)).toBeCloseTo((201_000 * 0.625 + 1_000 * 2.5) / 1e6)
})

test('the program is the last block of TypeScript', () => {
  expect(extractProgram('a\n```ts\none\n```\nb\n```ts\ntwo\n```\n```sh\nnpm i\n```')).toBe('two\n')
  expect(extractProgram('```\nplain\n```')).toBe('plain\n')
  expect(extractProgram('```ts\nnever closed')).toBe('never closed')
  expect(extractProgram('const bare = 1')).toBe('const bare = 1')
})

test('the pages are those of this repository', async () => {
  const guides = await readDocs('guides')
  expect(guides.pages.get('for-agents')).toContain('inject(')
  expect(guides.prompt).toContain('- cache: ')
  expect([...guides.pages.keys()].some((name) => name.startsWith('examples'))).toBe(false)
  const all = await readDocs('all')
  expect(all.pages.get('examples/repository')).toBeDefined()
  expect(all.pages.get(pageName('../examples/repository/app.ts'))).toContain('createApp')
  expect(all.pages.size).toBeGreaterThan(guides.pages.size)
  const agents = await readDocs('agents')
  expect(agents.pages.size).toBe(0)
  expect(agents.prompt).toBe(guides.pages.get('for-agents'))
  expect(pageName('./cache.md#tags')).toBe('cache')
  expect(dryRun([task('t1')], guides, DEFAULTS)).toMatch(/\$/)
})

test('an answer that is not recorded is no answer', async () => {
  writeFileSync(join(out, 'x'), '')
  const asked = new Replay(out).complete({} as never, { model: MODEL, task: 't1', call: 1 })
  await expect(asked).rejects.toBeInstanceOf(ModelError)
})

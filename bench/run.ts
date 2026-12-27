// Framework overhead against plain Hono, measured in-process (no network), so the numbers
// show what hino adds per request. Run with `pnpm bench`. With BENCH_OTEL=1 the app has the
// `otel()` plugin, without an SDK unless one is loaded with `--import`.
import {
  type CanActivate,
  ConflictException,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  type Input,
  Post,
  UseGuards,
} from 'hinojs'
import { otel } from 'hinojs/otel'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'

const Note = z.object({ text: z.string().min(1), tags: z.array(z.string()).default([]) })
const TOKEN = 'Bearer benchmark-token'

// --- plain Hono ---
const plain = new Hono()
plain.get('/hello/:name', (c) => c.json({ message: `Hello, ${c.req.param('name')}` }))
plain.post('/notes', async (c) => {
  const parsed = Note.safeParse(await c.req.json())
  if (!parsed.success) return c.json({ errors: parsed.error.issues }, 400)
  return c.json({ text: parsed.data.text, tags: parsed.data.tags.length }, 201)
})
plain.get(
  '/private',
  async (c, next) => {
    if (c.req.header('authorization') !== TOKEN) return c.json({ title: 'Unauthorized' }, 401)
    await next()
  },
  (c) => c.json({ ok: true }),
)

// The errors as problem-like JSON, as hino answers them. The default of plain Hono is a text,
// and a line in the console for each 500.
plain.get('/conflict', () => {
  throw new HTTPException(409)
})
plain.get('/broken', () => {
  throw new Error('broken')
})
plain.notFound((c) => c.json({ title: 'Not Found', status: 404 }, 404))
plain.onError((error, c) =>
  error instanceof HTTPException
    ? c.json({ title: 'Conflict', status: error.status }, error.status)
    : c.json({ title: 'Internal Server Error', status: 500 }, 500),
)

// --- hino ---
class TokenGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    return context.c.req.header('authorization') === TOKEN
  }
}

const createNote = { body: Note }

@Controller()
class BenchController {
  @Get('hello/:name')
  hello({ params }: { params: { name: string } }) {
    return { message: `Hello, ${params.name}` }
  }

  @Post('notes', createNote)
  create({ body }: Input<typeof createNote>) {
    return { text: body.text, tags: body.tags.length }
  }

  @Get('private')
  @UseGuards(TokenGuard)
  secret() {
    return { ok: true }
  }

  @Get('conflict')
  conflict() {
    throw new ConflictException()
  }

  @Get('broken')
  broken() {
    throw new Error('broken')
  }
}

const hino = await createApp({
  controllers: [BenchController],
  logger: false,
  plugins: process.env.BENCH_OTEL ? [otel()] : [],
})

const NOTE = '{"text":"hello","tags":["a","b"]}'
const note = (headers: Record<string, string>, body = NOTE) =>
  new Request('http://localhost/notes', { method: 'POST', headers, body })
// No text, which the schema refuses.
const INVALID = '{"text":"","tags":["a","b"]}'

type Fetch = (request: Request) => Response | Promise<Response>
const cases: Array<{ name: string; request: () => Request; status: number }> = [
  { name: 'GET, no schema', request: () => new Request('http://localhost/hello/ada'), status: 200 },
  {
    // With its length, as a client sends it: the body limit then only reads the header.
    name: 'POST, validated JSON body',
    request: () => note({ 'content-type': 'application/json', 'content-length': String(NOTE.length) }),
    status: 201,
  },
  {
    // Counted while it is read. Plain Hono has no limit here, so this is the price of one.
    name: 'POST, body without length',
    request: () => note({ 'content-type': 'application/json' }),
    status: 201,
  },
  {
    name: 'GET, guarded',
    request: () => new Request('http://localhost/private', { headers: { authorization: TOKEN } }),
    status: 200,
  },
  { name: 'GET, no route (404)', request: () => new Request('http://localhost/nothing'), status: 404 },
  {
    name: 'GET, thrown 409',
    request: () => new Request('http://localhost/conflict'),
    status: 409,
  },
  // With `logger: false`, so the error is written nowhere.
  { name: 'GET, error (500)', request: () => new Request('http://localhost/broken'), status: 500 },
  {
    name: 'POST, invalid body (400)',
    request: () =>
      note({ 'content-type': 'application/json', 'content-length': String(INVALID.length) }, INVALID),
    status: 400,
  },
]

const ITERATIONS = Number(process.env.BENCH_ITERATIONS ?? 40_000)
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 9)

async function round(fetch: Fetch, request: () => Request, status: number): Promise<number> {
  const start = performance.now()
  for (let i = 0; i < ITERATIONS; i++) {
    const response = await fetch(request())
    if (response.status !== status) throw new Error(`unexpected status ${response.status}`)
  }
  return ITERATIONS / ((performance.now() - start) / 1000)
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const format = (value: number) => Math.round(value).toLocaleString('en-US').padStart(9)

console.log(
  `${ITERATIONS.toLocaleString('en-US')} requests x ${ROUNDS} rounds per case, median requests/second\n`,
)
console.log(
  `${'case'.padEnd(28)}${'plain Hono'.padStart(12)}${'hinojs'.padStart(12)}${'hinojs/plain'.padStart(12)}`,
)
for (const { name, request, status } of cases) {
  const results = { plain: [] as number[], hino: [] as number[] }
  await round(plain.fetch, request, status) // warm up
  await round(hino.fetch, request, status)
  for (let i = 0; i < ROUNDS; i++) {
    // Alternate so drift affects both sides equally.
    results.plain.push(await round(plain.fetch, request, status))
    results.hino.push(await round(hino.fetch, request, status))
  }
  const a = median(results.plain)
  const b = median(results.hino)
  console.log(
    `${name.padEnd(28)}${format(a).padStart(12)}${format(b).padStart(12)}${`${((b / a) * 100).toFixed(1)}%`.padStart(12)}`,
  )
}

/**
 * Imports every entry of the package, then uses the ones whose peer dependencies install anywhere.
 * What needs a server (Redis) is in redis.ts.
 */
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { buildSchema } from 'graphql'
import {
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  Public,
  Scope,
  UseGuards,
} from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { braceml } from 'hinojs/braceml'
import { Cache, cache } from 'hinojs/cache'
import { createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { defineDatabase } from 'hinojs/drizzle'
import { graphql, Resolver, Subscription } from 'hinojs/graphql'
import { defineMessages, i18n } from 'hinojs/i18n'
import { Idempotent, idempotency } from 'hinojs/idempotency'
import { Loader } from 'hinojs/loader'
import { Locks, locks } from 'hinojs/lock'
import { Mailer, mail, memoryMail } from 'hinojs/mail'
import { mcp, Tool } from 'hinojs/mcp'
import { listen } from 'hinojs/node'
import { openapi } from 'hinojs/openapi'
import { otel } from 'hinojs/otel'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import { CircuitOpenError, circuitBreaker, retry, timeout } from 'hinojs/resilience'
import { Cron, schedule } from 'hinojs/schedule'
import { diskStorage, memoryStorage, Storage, storage } from 'hinojs/storage'
import { command, runCommand } from 'hinojs/tasks'
import { createTestApp } from 'hinojs/testing'
import { uploadParts } from 'hinojs/upload'
import { webhookSignature } from 'hinojs/webhooks'
import { type Connection, type Handlers, Socket, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { z } from 'zod'
import { check, equal, pause } from './report.js'

const off = { logger: false as const }

const manifest = JSON.parse(readFileSync('node_modules/hinojs/package.json', 'utf8'))
for (const key of Object.keys(manifest.exports)) {
  // It imports `cloudflare:workers`, which exists on Cloudflare alone: `pnpm test:workers`.
  if (key === './cloudflare/objects') continue
  const name = `hinojs${key.slice(1)}`
  await check(`import ${name}`, () => import(name))
}

@Controller('things')
class Things {
  @Public()
  @Get()
  @Tool({ description: 'Lists the things.' })
  list() {
    return ['one']
  }
}

await check('use hinojs/testing: a test app with an override', async () => {
  const app = await createTestApp({ controllers: [Things] })
  equal((await app.request('/things')).status, 200)
  await app.close()
})

const Reports = createQueue<{ id: number }>('reports')
const consumed: number[] = []
class Consumer {
  @Consume(Reports)
  run(payload: { id: number }) {
    consumed.push(payload.id)
  }
}

await check('use hinojs/queue: a job through memoryQueue()', async () => {
  const app = await createApp({ providers: [Consumer], plugins: [queues()], ...off })
  await app.get(Queues).add(Reports, { id: 7 })
  for (let i = 0; i < 100 && consumed.length === 0; i++) await pause(10)
  equal(consumed, [7])
  await app.close()
})

await check('use hinojs/cache and hinojs/lock in memory', async () => {
  const app = await createApp({ plugins: [cache(), locks()], ...off })
  let loads = 0
  const load = () => ++loads
  const entries = app.get(Cache)
  equal(
    [await entries.getOrSet('k', load, { ttl: 1000 }), await entries.getOrSet('k', load, { ttl: 1000 })],
    [1, 1],
  )
  const order: number[] = []
  const locker = app.get(Locks)
  await Promise.all(
    [1, 2].map((n) =>
      locker.run(
        'l',
        async () => {
          order.push(n)
          await pause(10)
          order.push(n)
        },
        { wait: 1000 },
      ),
    ),
  )
  equal(order, [1, 1, 2, 2])
  await app.close()
})

await check('use hinojs/resilience: a call that hangs, a retry and an open circuit', async () => {
  const circuit = circuitBreaker('things', { failures: 2 })
  const signals: AbortSignal[] = []
  const hang = (signal: AbortSignal) => {
    signals.push(signal)
    return new Promise<never>(() => {})
  }
  const call = retry(({ signal }) => circuit.run(() => timeout(20, hang, { signal })), {
    safe: true,
    backoff: 1,
  })
  equal(await call.catch((error: unknown) => error instanceof CircuitOpenError), true)
  // Two calls, both ended. The third was not made.
  equal(
    signals.map(({ aborted }) => aborted),
    [true, true],
  )
})

const loads: Array<readonly number[]> = []
@Injectable({ scope: Scope.REQUEST })
class Doubles extends Loader<number, number> {
  protected async load(keys: readonly number[]) {
    loads.push(keys)
    return new Map(keys.map((key) => [key, key * 2]))
  }
}
@Controller('doubles', { scope: Scope.REQUEST })
class DoubleController {
  private doubles = inject(Doubles)

  @Public()
  @Get()
  list() {
    // Each gets there after more awaits than the one before.
    return Promise.all(
      [1, 5, 20].map(async (turns) => {
        for (let i = 0; i < turns; i++) await undefined
        return this.doubles.get(turns)
      }),
    )
  }
}

await check('use hinojs/loader: one call for the keys of a request', async () => {
  const app = await createApp({ controllers: [DoubleController], ...off })
  equal(await (await app.request('/doubles')).json(), [2, 10, 40])
  equal(loads, [[1, 5, 20]])
  await app.close()
})

await check('use hinojs/openapi: the document', async () => {
  const app = await createApp({
    controllers: [Things],
    plugins: [openapi({ info: { title: 'Things', version: '1.0.0' } })],
    ...off,
  })
  const document: any = await (await app.request('/openapi.json')).json()
  equal(Object.keys(document.paths).includes('/things'), true)
  await app.close()
})

await check('use hinojs/mcp: tools/list', async () => {
  const app = await createApp({
    controllers: [Things],
    plugins: [mcp({ name: 'things', version: '1.0.0' })],
    ...off,
  })
  const response = await app.request('/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  const answer: any = await response.json()
  equal(answer.result.tools.length, 1)
  await app.close()
})

const limited = { body: z.object({ amount: z.number() }) }
let created = 0
@Controller('payments')
class Payments {
  @Public()
  @Idempotent()
  @Post('', limited)
  create({ body }: Input<typeof limited>) {
    return { id: ++created, amount: body.amount }
  }

  @Public()
  @RateLimit({ limit: 1, window: 60_000 })
  @Get('once')
  once() {
    return 'once'
  }
}

await check('use hinojs/rate-limit and hinojs/idempotency in memory', async () => {
  const app = await createApp({
    controllers: [Payments],
    plugins: [rateLimit({ limit: 100, window: 60_000 }), idempotency({ caller: () => 'ada' })],
    ...off,
  })
  const pay = () =>
    app.request('/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'key-1' },
      body: '{"amount":5}',
    })
  equal(
    [await (await pay()).json(), await (await pay()).json()],
    [
      { id: 1, amount: 5 },
      { id: 1, amount: 5 },
    ],
  )
  equal(
    [(await app.request('/payments/once')).status, (await app.request('/payments/once')).status],
    [200, 429],
  )
  await app.close()
})

await check('use hinojs/storage: disk and back', async () => {
  const app = await createApp({ plugins: [storage({ adapter: diskStorage('/tmp/files') })], ...off })
  const files = app.get(Storage)
  await files.put('a/b.txt', 'kept', { contentType: 'text/plain' })
  const file = await files.get('a/b.txt')
  equal(await new Response(file!.stream as never).text(), 'kept')
  await files.delete('a/b.txt')
  await app.close()
})

await check('use hinojs/mail with memoryMail()', async () => {
  const transport = memoryMail()
  const app = await createApp({
    plugins: [queues(), mail({ transport, from: 'shop@example.com' })],
    ...off,
  })
  await app.get(Mailer).send({ to: 'ada@example.com', subject: 'Hi', text: 'Hello' })
  for (let i = 0; i < 100 && transport.sent.length === 0; i++) await pause(10)
  equal(transport.sent.length, 1)
  await app.close()
})

@Controller('me')
class Me {
  @Get()
  get() {
    return 'me'
  }
}

await check('use hinojs/auth/jwt: without and with a token', async () => {
  const secret = 'a-secret-of-thirty-two-characters!!'
  const app = await createApp({
    controllers: [Me],
    plugins: [jwtAuth({ secret, alg: 'HS256' })],
    guards: [SignedIn],
    ...off,
  })
  const token = await sign({ sub: 'ada', exp: Math.floor(Date.now() / 1000) + 60 }, secret, 'HS256')
  const refused = await app.request('/me')
  const allowed = await app.request('/me', { headers: { authorization: `Bearer ${token}` } })
  equal([refused.status, allowed.status], [401, 200])
  await app.close()
})

const key = Buffer.from('a-secret-of-thirty-two-characters!!')
@Controller('hooks')
class Hooks {
  @Public()
  @Post('', { body: z.object({ paid: z.boolean() }) })
  @UseGuards(webhookSignature({ secret: key.toString('base64') }))
  receive() {
    return 'ok'
  }
}

await check('use hinojs/webhooks: a signed request', async () => {
  const app = await createApp({ controllers: [Hooks], ...off })
  const [id, time, body] = ['msg-1', String(Math.floor(Date.now() / 1000)), '{"paid":true}']
  const signature = createHmac('sha256', key).update(`${id}.${time}.${body}`).digest('base64')
  const send = (given: string) =>
    app.request('/hooks', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': time,
        'webhook-signature': `v1,${given}`,
      },
      body,
    })
  equal([(await send(signature)).status, (await send('AAAA')).status], [201, 401])
  await app.close()
})

@Controller('files')
class Uploads {
  @Public()
  @Post('form', { body: z.object({ file: z.file(), name: z.string() }) })
  form({ body }: any) {
    return { name: body.name, size: body.file.size }
  }

  @Public()
  @Post('parts')
  async parts(_input: Input, c: Context) {
    const sizes: number[] = []
    for await (const part of uploadParts(c, { maxFileSize: 1024 })) {
      if (part.kind === 'file') sizes.push((await new Response(part.stream as never).bytes()).length)
    }
    return { sizes }
  }
}

await check('use forms, and hinojs/upload: uploadParts()', async () => {
  const app = await createApp({ controllers: [Uploads], ...off })
  const form = new FormData()
  form.set('name', 'n')
  form.set('file', new File(['12345'], 'a.txt', { type: 'text/plain' }))
  equal(await (await app.request('/files/form', { method: 'POST', body: form })).json(), {
    name: 'n',
    size: 5,
  })
  equal(await (await app.request('/files/parts', { method: 'POST', body: form })).json(), { sizes: [5] })
  await app.close()
})

const messages = defineMessages('en', { hello: 'Hello' }, { de: { hello: 'Hallo' } })
@Controller('greeting')
class Greeting {
  @Public()
  @Get()
  get() {
    return { text: messages.current().t('hello') }
  }
}

await check('use hinojs/i18n: the language of a request', async () => {
  const app = await createApp({ controllers: [Greeting], plugins: [i18n(messages)], ...off })
  const response = await app.request('/greeting', { headers: { 'accept-language': 'de' } })
  equal(await response.json(), { text: 'Hallo' })
  await app.close()
})

@Injectable()
class Resolvers {
  hello = ({ name }: { name: string }) => `Hello ${name}`
}

await check('use hinojs/graphql: a query, and one that is refused', async () => {
  const schema = buildSchema('type Query { hello(name: String!): String }')
  const app = await createApp({ plugins: [graphql({ schema, resolvers: [Resolvers] })], ...off })
  const ask = (query: string) =>
    app.request('/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query }),
    })
  equal(await (await ask('{ hello(name: "Ada") }')).json(), { data: { hello: 'Hello Ada' } })
  equal((await ask('{ __schema { types { name } } }')).status, 422)
  await app.close()
})

@Resolver()
class Ticks {
  @Subscription()
  async *ticks() {
    yield 1
    await pause(20)
    yield 2
  }
}

await check('use hinojs/graphql: a subscription with two events', async () => {
  const schema = buildSchema('type Query { hello(name: String!): String } type Subscription { ticks: Int }')
  const app = await createApp({
    plugins: [graphql({ schema, resolvers: [Resolvers, Ticks], subscriptions: true })],
    ...off,
  })
  const response = await app.request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: '{"query":"subscription { ticks }"}',
  })
  equal(
    await response.text(),
    ':\n\nevent: next\ndata: {"data":{"ticks":1}}\n\nevent: next\ndata: {"data":{"ticks":2}}\n\n' +
      'event: complete\ndata:\n\n',
  )
  await app.close()
})

await check('use hinojs/client with hinojs/client/manifest', async () => {
  const app = await createApp({ controllers: [Things], ...off })
  const client = createClient<{ things: typeof Things }>(createClientManifest(app, { things: Things }), {
    baseUrl: 'http://check',
    fetch: (url, init) => Promise.resolve(app.request(url, init)),
  })
  equal(await client.things.list(), ['one'])
  await app.close()
})

await check('use hinojs/otel without an SDK', async () => {
  const app = await createApp({ controllers: [Things], plugins: [otel()], ...off })
  equal((await app.request('/things')).status, 200)
  await app.close()
})

await check('use hinojs/braceml: the plugin boots', async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  mkdirSync('/tmp/views', { recursive: true })
  writeFileSync('/tmp/views/home.braceml', 'p { "hello" }\n')
  const app = await createApp({ plugins: [braceml({ views: '/tmp/views' })], ...off })
  await app.close()
})

await check('use hinojs/tasks: runCommand()', async () => {
  const sum = command({ run: () => 1 + 1 })
  const app = await createApp({ ...off })
  equal(await runCommand(app, sum), 2)
  await app.close()
})

let cronRuns = 0
class Nightly {
  @Cron('* * * * * *')
  run() {
    cronRuns++
  }
}

await check('use hinojs/schedule: a @Cron job, through croner', async () => {
  const app = await createApp({ providers: [Nightly], plugins: [schedule()], ...off })
  for (let i = 0; i < 150 && cronRuns === 0; i++) await pause(10)
  equal(cronRuns > 0, true)
  await app.close()
})

await check('use hinojs/storage in memory', async () => {
  const app = await createApp({ plugins: [storage({ adapter: memoryStorage() })], ...off })
  await app.get(Storage).put('a', 'kept', { contentType: 'text/plain' })
  equal(await new Response((await app.get(Storage).get('a'))!.stream as never).text(), 'kept')
  await app.close()
})

const notes = pgTable('notes', { id: integer().primaryKey(), text: text().notNull() })
const relations = defineRelations({ notes })
const { Database } = defineDatabase(relations, () => drizzle({ client: new PGlite(), relations }))

await check('use hinojs/drizzle on PGlite: a transaction that rolls back', async () => {
  const app = await createApp({ providers: [Database], ...off })
  const database = app.get(Database)
  await database.db.execute(sql`create table notes (id integer primary key, text text not null)`)
  await database.transaction(async () => void (await database.db.insert(notes).values({ id: 1, text: 'a' })))
  await database
    .transaction(async () => {
      await database.db.insert(notes).values({ id: 2, text: 'b' })
      throw new Error('undo')
    })
    .catch(() => {})
  equal((await database.db.select().from(notes)).length, 1)
  await app.close()
})

await check('use hinojs/node: listen(), and close', async () => {
  const app = await createApp({ controllers: [Things], ...off })
  const server = await listen(app, { port: 0, signals: false })
  const response = await fetch(`http://127.0.0.1:${server.port}/things`)
  equal(await response.json(), ['one'])
  await server.close()
})

const echo = { receive: { say: z.string() }, send: { said: z.string() } }
@Controller('echo')
class Echo {
  @Public()
  @Socket('', echo)
  join(_input: Input, socket: Connection<typeof echo>): Handlers<typeof echo> {
    return { say: (value) => socket.send('said', value) }
  }
}

await check('use hinojs/ws with listen(): a message there and back', async () => {
  const app = await createApp({ controllers: [Echo], plugins: [sockets()], ...off })
  const server = await listen(app, { port: 0, signals: false })
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/echo`)
  const answer = new Promise<string>((resolve, reject) => {
    socket.onmessage = (event) => resolve(String(event.data))
    socket.onerror = () => reject(new Error('the socket failed'))
    socket.onopen = () => socket.send(JSON.stringify({ event: 'say', data: 'hi' }))
  })
  equal((await answer).includes('hi'), true)
  socket.close()
  await server.close()
})

// What a runtime keeps open must not hold the check.
process.exit(process.exitCode ?? 0)

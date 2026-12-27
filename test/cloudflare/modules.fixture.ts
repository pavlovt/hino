// The modules that no other Worker here uses, for modules.workers.ts. `CASE` says which app it is.

import { waitUntil } from 'cloudflare:workers'
import { context, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { createTables } from 'brace-auth'
import { fromDrizzle } from 'brace-auth/drizzle'
import { createAuth } from 'brace-auth/hono'
import { defineRelations } from 'drizzle-orm'
import { drizzle as d1 } from 'drizzle-orm/d1'
import { drizzle as postgres } from 'drizzle-orm/node-postgres'
import { pgTable, text as pgText, serial } from 'drizzle-orm/pg-core'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { createSelectSchema } from 'drizzle-orm/zod'
import { buildSchema } from 'graphql'
import { App, Controller, Get, Injectable, type Input, inject, Scope } from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { braceAuthPlugin, userKey } from 'hinojs/brace-auth'
import { createClient } from 'hinojs/client'
import { createClientManifest } from 'hinojs/client/manifest'
import { Bindings, createWorker } from 'hinojs/cloudflare'
import { defineDatabase } from 'hinojs/drizzle'
import { assertRow, factory } from 'hinojs/drizzle/factory'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { graphql } from 'hinojs/graphql'
import { defineMessages, i18n } from 'hinojs/i18n'
import { Loader } from 'hinojs/loader'
import { mcp, Tool } from 'hinojs/mcp'
import { otel } from 'hinojs/otel'
import { circuitBreaker, retry, timeout } from 'hinojs/resilience'
import type { Context } from 'hono'
import { getCookie } from 'hono/cookie'
import { z } from 'zod'

// Cloudflare has it since 2025, and Hino's own types of the module do not need it.
declare module 'cloudflare:workers' {
  export function waitUntil(promise: Promise<unknown>): void
}

declare global {
  namespace Cloudflare {
    interface Env {
      CASE: string
      ITSELF: { fetch(request: Request | string): Promise<Response> }
      JWKS_URL: string
      HYPERDRIVE: { readonly connectionString: string }
      COLLECTOR: string
      MODULES_DB: Parameters<typeof d1>[0]
    }
  }
}

// --- hinojs/auth and hinojs/auth/jwt
const Caller = callerKey<{ sub?: string }>()

@Controller('me')
class MeController {
  @Get()
  me(_: Input, c: Context) {
    return { sub: Caller.get(c).sub }
  }
}

// --- hinojs/i18n
const messages = defineMessages('en', { hello: 'Hello' }, { de: { hello: 'Hallo' } })

// --- hinojs/resilience
const circuit = circuitBreaker('other')

// --- the rest, with routes of one controller
const Item = z.object({ id: z.number(), name: z.string() })
const things = pgTable('things', { id: serial().primaryKey(), name: pgText().notNull() })

@Controller()
class Things {
  @Get('hello')
  hello() {
    return { text: messages.current().t('hello') }
  }

  @Tool({ description: 'Adds two numbers' })
  @Get('add', { query: z.object({ a: z.coerce.number(), b: z.coerce.number() }) })
  add({ query }: Input<{ query: z.ZodType<{ a: number; b: number }> }>) {
    return { sum: query.a + query.b }
  }

  /** The first call hangs, and the second answers. */
  @Get('again')
  async again() {
    let calls = 0
    let ended = false
    const call = (signal: AbortSignal) => {
      if (++calls > 1) return calls
      signal.addEventListener('abort', () => (ended = true))
      return new Promise<never>(() => {})
    }
    const answer = await retry(({ signal }) => circuit.run(() => timeout(50, call, { signal })), {
      safe: true,
    })
    return { answer, ended, circuit: circuit.state }
  }

  @Get('items', { query: pageQuery({ max: 5 }), response: pageOf(createSelectSchema(things)) })
  items() {
    return { items: [{ id: 1, name: 'one', secret: 'x' }], nextCursor: null }
  }
}

// --- hinojs/graphql
@Injectable()
class Resolvers {
  hello = ({ name }: { name: string }) => `Hello ${name}`
}
const schema = buildSchema('type Query { hello(name: String!): String }')

// --- hinojs/loader: one call for keys that are asked for after a different number of awaits
@Injectable({ scope: Scope.REQUEST })
class Doubles extends Loader<number, number> {
  calls = 0

  protected async load(keys: readonly number[]) {
    this.calls++
    return new Map(keys.map((key) => [key, key * 2]))
  }
}

@Controller('doubles', { scope: Scope.REQUEST })
class DoubleController {
  private doubles = inject(Doubles)

  @Get()
  async list() {
    const rows = await Promise.all(
      [1, 5, 20].map(async (turns) => {
        for (let i = 0; i < turns; i++) await undefined
        return this.doubles.get(turns)
      }),
    )
    return { rows, calls: this.doubles.calls }
  }
}

// --- hinojs/client, and its manifest, inside a Worker
@Controller('items')
class ItemController {
  @Get('', { response: Item.array() })
  list() {
    return [{ id: 1, name: 'one' }]
  }
}
const api = { items: ItemController }

@Controller()
class CallerController {
  private env = inject(Bindings)
  private app = inject(App)

  @Get('manifest')
  manifest() {
    return createClientManifest(this.app, api)
  }

  @Get('through-client')
  through() {
    const client = createClient<typeof api>(createClientManifest(this.app, api), {
      baseUrl: 'http://itself',
      fetch: (url, init) => this.env.ITSELF.fetch(new Request(url, init)),
    })
    return client.items.list()
  }
}

// --- hinojs/otel: an exporter of its own over fetch, which `waitUntil` keeps alive
function traced(collector: string) {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable())
  trace.setGlobalTracerProvider(
    new TracerProvider({
      spanProcessors: [
        new SimpleSpanProcessor({
          exporter: {
            export(spans, done) {
              const names = spans.map(({ name }) => name)
              waitUntil(fetch(collector, { method: 'POST', body: JSON.stringify(names) }))
              done({ code: 0 })
            },
            shutdown: async () => {},
          },
        }),
      ],
    }),
  )
}

// --- hinojs/brace-auth on D1, through Drizzle
const Who = userKey<any>()
const { Database } = defineDatabase(defineRelations({ things }), () =>
  postgres(inject(Bindings).HYPERDRIVE.connectionString),
)

@Controller('private')
class PrivateController {
  @Get()
  me(_: Input, c: Context) {
    return { email: Who.get(c).email }
  }
}

// --- hinojs/drizzle/factory on D1
const rows = sqliteTable('factory_rows', { id: integer().primaryKey(), name: text().notNull() })
const rowFactory = factory(rows, (n) => ({ name: `row ${n}` }))

@Controller('factory')
class FactoryController {
  private env = inject(Bindings)

  @Get()
  async make() {
    const db = d1(this.env.MODULES_DB)
    await this.env.MODULES_DB.exec('drop table if exists factory_rows')
    await this.env.MODULES_DB.exec('create table factory_rows (id integer primary key, name text not null)')
    const made = await rowFactory.create(db)
    await assertRow(db, rows, { id: made.id })
    return made
  }
}

export default createWorker((env) => {
  switch (env.CASE) {
    case 'auth':
      return {
        controllers: [MeController],
        // A bearer token or a session cookie.
        plugins: [auth({ authenticator: () => ({ authenticate: signedIn }) })],
        guards: [SignedIn],
      }
    case 'jwt':
      return {
        controllers: [MeController],
        plugins: [jwtAuth({ secret: 'a-secret-of-more-than-thirty-two-bytes', alg: 'HS256' })],
        guards: [SignedIn],
      }
    case 'jwks':
      return {
        controllers: [MeController],
        plugins: [jwtAuth({ jwks: { url: env.JWKS_URL, algorithms: ['RS256'] } })],
        guards: [SignedIn],
      }
    case 'brace':
      return {
        controllers: [PrivateController],
        plugins: [
          braceAuthPlugin({
            auth: async () => {
              const db = fromDrizzle(d1(inject(Bindings).MODULES_DB))
              await createTables(db)
              return createAuth(db, { issuer: 'test', me: () => ({}), newAccount: () => ({}) })
            },
          }),
        ],
        guards: [SignedIn],
      }
    case 'brace-pg':
      return {
        controllers: [PrivateController],
        providers: [Database],
        plugins: [
          braceAuthPlugin({
            auth: async () => {
              const db = fromDrizzle(inject(Database).db)
              await createTables(db)
              return createAuth(db, { issuer: 'test', me: () => ({}), newAccount: () => ({}) })
            },
          }),
        ],
        guards: [SignedIn],
      }
    case 'otel':
      traced(env.COLLECTOR)
      return { controllers: [Things], plugins: [otel(), mcp({ name: 'test', version: '1.0.0' })] }
    case 'graphql':
      return { plugins: [graphql({ schema, resolvers: [Resolvers] })] }
    case 'client':
      return { controllers: [ItemController, CallerController] }
    case 'factory':
      return { controllers: [FactoryController] }
    default:
      return {
        controllers: [Things, DoubleController],
        plugins: [i18n(messages), mcp({ name: 'test', version: '1.0.0' })],
      }
  }
})

/** A token of the header, or a session that a cookie names. */
function signedIn(c: Context) {
  const token = c.req.header('authorization') === 'Bearer token-of-ada'
  return token || getCookie(c, 'session') === 'ada' ? { sub: 'ada' } : null
}

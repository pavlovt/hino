// The modules of modules.fixture.ts on workerd.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createClient } from 'hinojs/client'
import { sign } from 'hono/jwt'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { root } from './harness.js'

// brace-auth on PostgreSQL needs a server: POSTGRES_URL, as for data.workers.ts.
const postgres = process.env.POSTGRES_URL
const CASES = ['auth', 'jwt', 'jwks', 'brace', 'brace-pg', 'otel', 'client', 'factory', 'graphql', 'plain']
const collected: string[] = []
let outside: Server
let server: any
let keys: { publicKey: CryptoKey; privateKey: CryptoKey }

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as typeof keys
  const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'one' }
  // The keys of an identity provider, and a collector of spans.
  outside = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    if (request.url === '/traces') collected.push(...JSON.parse(body))
    response.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] }))
  })
  await new Promise<void>((resolve) => outside.listen(57086, '127.0.0.1', resolve))
  const here = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`
  const { createTestHarness } = await import('wrangler')
  server = createTestHarness({
    root,
    workers: CASES.map((name) => ({
      config: {
        name,
        main: 'modules.fixture.ts',
        compatibility_date: '2026-12-01',
        // The JWKS is fetched with `redirect: 'error'`, which Workers refuse without the second flag.
        compatibility_flags: ['nodejs_compat'],
        vars: { CASE: name, JWKS_URL: `${here}/jwks`, COLLECTOR: `${here}/traces` },
        services: [{ binding: 'ITSELF', service: name }],
        d1_databases: [{ binding: 'MODULES_DB', database_id: name, database_name: name }],
        hyperdrive: [
          {
            binding: 'HYPERDRIVE',
            id: name,
            localConnectionString: postgres ?? 'postgres://a:b@127.0.0.1:1/none',
          },
        ],
      },
    })),
  })
  await server.listen()
}, 90_000)
afterAll(async () => {
  await server?.close()
  outside?.close()
})

const ask = async (
  name: string,
  path: string,
  headers: Record<string, string> = {},
  init: RequestInit = {},
) => {
  const response = await server.getWorker(name).fetch(`http://app.test${path}`, { ...init, headers })
  return {
    status: response.status as number,
    headers: response.headers as Headers,
    body: (await response.json()) as any,
  }
}
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })

it('auth: a guard with a bearer token or a session cookie', async () => {
  expect((await ask('auth', '/me')).status).toBe(401)
  expect((await ask('auth', '/me', bearer('token-of-ada'))).body).toEqual({ sub: 'ada' })
  expect((await ask('auth', '/me', { cookie: 'session=ada' })).body).toEqual({ sub: 'ada' })
})

it('auth/jwt: HS256 with a secret', async () => {
  const token = await sign({ sub: 'ada' }, 'a-secret-of-more-than-thirty-two-bytes', 'HS256')
  expect((await ask('jwt', '/me', bearer(token))).body).toEqual({ sub: 'ada' })
  expect((await ask('jwt', '/me', bearer(`${token}x`))).status).toBe(401)
})

it('auth/jwt: keys from a JWKS, for two requests one after the other', async () => {
  const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.privateKey)), kid: 'one', alg: 'RS256' }
  const token = await sign({ sub: 'ada' }, jwk as never, 'RS256')
  for (let i = 0; i < 2; i++) expect((await ask('jwks', '/me', bearer(token))).body).toEqual({ sub: 'ada' })
})

it('i18n: the language of the request', async () => {
  expect((await ask('plain', '/hello')).body).toEqual({ text: 'Hello' })
  expect((await ask('plain', '/hello', { 'accept-language': 'de' })).body).toEqual({ text: 'Hallo' })
})

it('resilience: a call that hangs is ended and made again', async () => {
  expect((await ask('plain', '/again')).body).toEqual({ answer: 2, ended: true, circuit: 'closed' })
})

it('graphql: a query, and one that is refused', async () => {
  const query = (text: string) =>
    ask(
      'graphql',
      '/graphql',
      { 'content-type': 'application/json' },
      { method: 'POST', body: JSON.stringify({ query: text }) },
    )
  expect((await query('{ hello(name: "Ada") }')).body).toEqual({ data: { hello: 'Hello Ada' } })
  expect((await query('{ __schema { types { name } } }')).status).toBe(422)
})

it('loader: one call for the keys of a request', async () => {
  expect((await ask('plain', '/doubles')).body).toEqual({ rows: [2, 10, 40], calls: 1 })
})

it('mcp: a tool called over HTTP', async () => {
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://app.test/mcp'), {
      fetch: async (input, init) => server.getWorker('plain').fetch(input, init),
    }),
  )
  const result: any = await client.callTool({
    name: (await client.listTools()).tools[0]!.name,
    arguments: { a: 2, b: 3 },
  })
  expect(JSON.parse(result.content[0].text)).toEqual({ sum: 5 })
  await client.close()
})

it('drizzle/zod: page schemas and a response of a table', async () => {
  expect((await ask('plain', '/items?limit=9')).status).toBe(400)
  expect((await ask('plain', '/items?limit=2')).body).toEqual({
    items: [{ id: 1, name: 'one' }],
    nextCursor: null,
  })
})

it('drizzle/factory: rows in D1', async () => {
  expect((await ask('factory', '/factory')).body).toEqual({ id: 1, name: 'row 1' })
})

it('otel: the span of a request reaches an exporter', async () => {
  await ask('otel', '/add?a=1&b=2')
  await vi.waitFor(() => expect(collected).toContain('GET /add'), { timeout: 5000 })
})

it('client: inside a Worker, and from Node to one', async () => {
  expect((await ask('client', '/through-client')).body).toEqual([{ id: 1, name: 'one' }])
  const manifest = (await ask('client', '/manifest')).body
  const client = createClient<any>(manifest, {
    baseUrl: 'http://app.test',
    fetch: (input, init) => server.getWorker('client').fetch(input, init),
  })
  expect(await (client as any).items.list()).toEqual([{ id: 1, name: 'one' }])
})

// D1 has no `BEGIN`, so brace-auth cannot make an account there. Only its guard is shown to work.
it('brace-auth: boots on D1 and refuses a caller, and signing up fails', async () => {
  expect((await ask('brace', '/private')).status).toBe(401)
  const response = await server.getWorker('brace').fetch('http://app.test/auth/setup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ada@example.com', password: 'a-long-password-of-ada' }),
  })
  expect(response.status).toBe(500)
  await vi.waitFor(() =>
    expect(
      server
        .getLogs()
        .map((line: any) => line.message)
        .join('\n'),
    ).toContain('D1_ERROR'),
  )
})

it.skipIf(!postgres)(
  'brace-auth on PostgreSQL through Hyperdrive: sign up, a session, sign out',
  async () => {
    const send = (path: string, body: object, headers: Record<string, string> = {}) =>
      server.getWorker('brace-pg').fetch(`http://app.test${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://app.test', ...headers },
        body: JSON.stringify(body),
      })
    const account = { email: 'ada@example.com', password: 'a-long-password-of-ada' }
    // `setup` makes the first account, and refuses when the database has one from a run before.
    await send('/auth/setup', account)
    const signedIn = await send('/auth/login', account)
    expect(signedIn.status).toBe(200)
    const session = bearer(((await signedIn.json()) as { token: string }).token)
    expect((await ask('brace-pg', '/private', session)).body).toEqual({ email: account.email })
    expect((await send('/auth/logout', {}, session)).status).toBeLessThan(300)
    expect((await ask('brace-pg', '/private', session)).status).toBe(401)
  },
)

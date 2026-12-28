import { runInNewContext } from 'node:vm'
import { buildSchema, getIntrospectionQuery, parse } from 'graphql'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { type GraphqlOptions, graphql, signalOf } from '../../src/graphql/index.js'
import {
  type App,
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Injectable,
  UnauthorizedException,
  UseGuards,
} from '../../src/index.js'
import { openapi } from '../../src/openapi/index.js'

@Injectable()
class Resolvers {
  hello = () => 'Hello'
}

@Injectable()
class NeedsToken implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    if (c.req.header('authorization') !== 'Bearer ada') throw new UnauthorizedException('Sign in first')
    return true
  }
}

const start = (options: Partial<GraphqlOptions> = {}, appOptions: AppOptions = {}) =>
  createApp({
    logger: false,
    ...appOptions,
    plugins: [
      graphql({
        schema: buildSchema('type Query { hello: String }'),
        resolvers: [Resolvers],
        introspection: true,
        ui: 'graphiql',
        ...options,
      }),
    ],
  })

const loaded = (html: string) => html.match(/<(?:script src|link)[^>]*>/g)!

afterEach(() => {
  vi.unstubAllEnvs()
})

test('there is no page unless it is asked for', async () => {
  for (const ui of [undefined, false] as const) {
    const app = await start({ ui, introspection: false })
    expect(app.plainRoutes()).toEqual([])
    expect((await app.request('/graphiql')).status).toBe(404)
  }
})

test('the page loads fixed versions that the browser checks, or what the app serves', async () => {
  const response = await (await start()).request('/graphiql')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/html')
  const usual = loaded(await response.text())
  expect(usual).toHaveLength(4)
  for (const tag of usual) {
    expect(tag).toMatch(
      /"https:\/\/cdn\.jsdelivr\.net\/npm\/[a-z-]+@\d+\.\d+\.\d+\/[^"]+" integrity="sha384-[^"]{64}" crossorigin="anonymous"/,
    )
  }

  const app = await start({ uiAssets: '/files/' })
  const own = loaded(await (await app.request('/graphiql')).text()).join()
  for (const name of [
    'graphiql.min.css',
    'react.production.min.js',
    'react-dom.production.min.js',
    'graphiql.min.js',
  ]) {
    expect(own).toContain(`"/files/${name}"`)
  }
  expect(own).not.toMatch(/integrity|https:/)
})

interface Props {
  fetcher(request: object, options?: object): Promise<unknown>
}

/** Runs the script of the page, and gives the function that GraphiQL asks with. */
async function fetcherOf(app: App) {
  const html = await (await app.request('/graphiql')).text()
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!
  const sent: RequestInit[] = []
  const rendered: Props[] = []
  runInNewContext(script, {
    JSON,
    Headers,
    AbortController,
    TextDecoder,
    fetch: (url: string, init: RequestInit) => {
      sent.push(init)
      return Promise.resolve(app.request(url, init))
    },
    document: { getElementById: () => ({}) },
    GraphiQL: { GraphQL: { parse } },
    React: { createElement: (_: string, props: Props) => props },
    ReactDOM: { createRoot: () => ({ render: (props: Props) => void rendered.push(props) }) },
  })
  return { ask: rendered[0]!.fetcher, sent }
}

test('the page asks the endpoint, under the prefix, with the headers that were typed', async () => {
  const app = await start(
    { path: 'admin/graphql' },
    {
      prefix: 'api',
      guards: [NeedsToken],
      requireGuards: true,
      mount: [{ path: 'other/admin/graphql', router: new Hono() }],
    },
  )
  // The page itself has no guard: a browser that opens it cannot send a token.
  const { ask, sent } = await fetcherOf(app)
  expect(await ask({ query: '{ hello }' })).toMatchObject({ status: 401, detail: 'Sign in first' })
  const headers = { Authorization: 'Bearer ada', 'Content-Type': 'text/plain' }
  expect(await ask({ query: '{ hello }' }, { headers })).toEqual({ data: { hello: 'Hello' } })
  expect(await ask({ query: getIntrospectionQuery() }, { headers })).toMatchObject({
    data: { __schema: { queryType: { name: 'Query' } } },
  })
  expect(sent.every(({ credentials }) => credentials === 'same-origin')).toBe(true)
  expect(app.plainRoutes()).toEqual([{ method: 'GET', path: '/graphiql' }])
})

test.each(['/', ''])('the page asks an endpoint with the path %j at the prefix', async (path) => {
  const app = await start({ path }, { prefix: 'api', mount: [{ path: 'x', router: new Hono() }] })
  expect(await (await app.request('/graphiql')).text()).toContain('fetch("/api", {')
  const { ask } = await fetcherOf(app)
  expect(await ask({ query: '{ hello }' })).toEqual({ data: { hello: 'Hello' } })
  // Without a prefix it is at the root.
  expect(await (await (await start({ path })).request('/graphiql')).text()).toContain('fetch("/", {')
})

test('the page is in no frame and in no cache, and a policy of the app stays', async () => {
  const { headers } = await (await start()).request('/graphiql')
  expect(headers.get('x-frame-options')).toBe('DENY')
  expect(headers.get('content-security-policy')).toBe("frame-ancestors 'none'")
  expect(headers.get('cache-control')).toBe('no-store')

  const policy: MiddlewareHandler = async (c, next) => {
    c.header('content-security-policy', "base-uri 'none'")
    await next()
  }
  const response = await (await start({}, { middleware: [policy] })).request('/graphiql')
  expect(response.headers.get('content-security-policy')).toBe("base-uri 'none', frame-ancestors 'none'")
})

test('with subscriptions the page has a fetcher that listens, and is otherwise the same', async () => {
  const schema = buildSchema('type Query { hello: String } type Subscription { ticks: String }')
  let ended = 0
  @Injectable()
  class Ticks extends Resolvers {
    async *ticks(_args: unknown, c: Context) {
      try {
        yield 'one'
        yield 'two'
        await new Promise<void>((resolve) => signalOf(c).addEventListener('abort', () => resolve()))
      } finally {
        ended++
      }
    }
  }
  const pageOf = async (options: Partial<GraphqlOptions>) => {
    const app = await start({ schema, resolvers: [Ticks], ...options })
    return { app, html: await (await app.request('/graphiql')).text() }
  }
  const { html: usual } = await pageOf({})
  const { app, html } = await pageOf({ subscriptions: true })
  expect(usual).not.toContain('text/event-stream')
  expect(html).toContain('text/event-stream')
  expect(loaded(html)).toEqual(loaded(usual))

  const { ask, sent } = await fetcherOf(app)
  const listen = async (query: string, operationName?: string) =>
    // The parsed copy that GraphiQL passes is of an earlier text: it must not decide.
    (await ask(
      { query, operationName },
      { documentAST: parse('{ hello }') },
    )) as AsyncIterableIterator<unknown>
  expect(await ask({ query: '{ hello }' }, { documentAST: parse('{ hello }') })).toEqual({
    data: { hello: 'Hello' },
  })

  const events = await listen('query A { hello } subscription B { ticks }', 'B')
  expect(await events.next()).toEqual({ value: { data: { ticks: 'one' } }, done: false })
  expect(await events.next()).toEqual({ value: { data: { ticks: 'two' } }, done: false })
  expect(new Headers(sent.at(-1)!.headers).get('accept')).toBe('text/event-stream, application/json')
  // The stop button, while the page waits for the next event.
  const waiting = events.next()
  expect(await events.return!()).toEqual({ value: undefined, done: true })
  expect(await waiting).toEqual({ value: undefined, done: true })
  await vi.waitFor(() => expect(ended).toBe(1))

  // A refusal is JSON, and one result.
  const refused = await listen('subscription { nothing }')
  expect(await refused.next()).toMatchObject({ value: { errors: [{}] }, done: false })
  expect((await refused.next()).done).toBe(true)

  // A stream that was cut says so.
  const cut = await listen('subscription { ticks }')
  await cut.next()
  await cut.next()
  const last = cut.next()
  await app.close()
  expect(await last).toMatchObject({
    value: { errors: [{ message: expect.stringContaining('The stream ended') }] },
  })
  expect((await cut.next()).done).toBe(true)
})

test('without introspection the page stops the boot', async () => {
  await expect(start({ introspection: false })).rejects.toThrow('needs `introspection: true`')
  await expect(start({ introspection: undefined })).rejects.toThrow('needs `introspection: true`')
})

test('in production it stops the boot, unless the option allows it', async () => {
  vi.stubEnv('NODE_ENV', 'production')
  await expect(start()).rejects.toThrow('NODE_ENV is `production`')
  expect((await (await start({ uiInProduction: true })).request('/graphiql')).status).toBe(200)
  await expect(start({ ui: false })).resolves.toBeDefined()
})

test('a page behind guards stops the boot', async () => {
  @Controller('admin/:part')
  @UseGuards(NeedsToken)
  class Admin {
    @Get()
    list() {}
  }
  const unknown = { guards: [NeedsToken], guardUnknownPaths: true }
  await expect(start({}, unknown)).rejects.toThrow('guards run for every path under /,')
  await expect(start({ ui: 'api/graphiql' }, { ...unknown, prefix: 'api' })).rejects.toThrow('under /api,')
  const admin = { controllers: [Admin], guardUnknownPaths: true }
  await expect(start({ ui: 'admin/x/graphiql' }, admin)).rejects.toThrow('under /admin/:part,')
  const mount = [{ path: 'tools', router: new Hono(), guards: [NeedsToken] }]
  await expect(start({ ui: 'tools/graphiql' }, { mount })).rejects.toThrow('under /tools,')

  // Outside of them it is answered.
  for (const [options, appOptions] of [
    [{}, { ...unknown, prefix: 'api' }],
    [{ ui: 'admin' }, admin],
    [{}, { mount }],
    [{}, { guards: [NeedsToken] }],
  ] as Array<[Partial<GraphqlOptions>, AppOptions]>) {
    const app = await start(options, appOptions)
    expect((await app.request(`/${options.ui ?? 'graphiql'}`)).status).toBe(200)
  }
})

test('a page on the path of the endpoint stops the boot', async () => {
  for (const ui of ['graphql', '/graphql/', 'graphql/ui']) {
    await expect(start({ ui })).rejects.toThrow('the endpoint at /graphql takes that path')
  }
  // The endpoint is somewhere else then.
  expect((await (await start({ ui: 'graphql' }, { prefix: 'api' })).request('/graphql')).status).toBe(200)
})

test('the page asks an endpoint at the prefix, not the OpenAPI page, which is outside of it', async () => {
  const app = await createApp({
    logger: false,
    prefix: 'api/v1',
    plugins: [
      graphql({
        schema: buildSchema('type Query { hello: String }'),
        resolvers: [Resolvers],
        introspection: true,
        ui: 'graphiql',
        path: '/',
      }),
      openapi({ info: { title: 'Hello', version: '1.0.0' }, ui: 'docs' }),
    ],
  })
  expect(await (await app.request('/graphiql')).text()).toContain('fetch("/api/v1", {')
})

test('the guards of the OpenAPI page are at its own path, so GraphiQL may be below it', async () => {
  const beside = (ui: string) =>
    createApp({
      logger: false,
      guards: [NeedsToken],
      plugins: [
        openapi({ info: { title: 'Hello', version: '1.0.0' }, ui: 'docs' }),
        graphql({
          schema: buildSchema('type Query { hello: String }'),
          resolvers: [Resolvers],
          introspection: true,
          ui,
        }),
      ],
    })
  const app = await beside('docs/graphiql')
  expect((await app.request('/docs')).status).toBe(401)
  expect((await app.request('/docs/graphiql')).status).toBe(200)
  // The same path is taken, and guarded.
  await expect(beside('docs')).rejects.toThrow('the page `ui` is at /docs, and guards run')
})

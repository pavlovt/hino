import { type Context, Hono } from 'hono'
import { expect, test } from 'vitest'
import { z } from 'zod'
import {
  type Authenticator,
  auth,
  definePermissions,
  firstOf,
  type PermissionChecks,
  type PermissionRule,
  RolesGuard,
  type SelectiveAuthenticator,
  SignedIn,
  signedInAs,
} from '../../src/auth/index.js'
import {
  Controller,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Public,
  Roles,
  Sse,
  UseGuards,
} from '../../src/index.js'
import { mcp, Tool } from '../../src/mcp/index.js'
import { listen } from '../../src/node/index.js'
import { openapi } from '../../src/openapi/index.js'
import { connect, createTestApp } from '../../src/testing/index.js'
import { Socket, sockets } from '../../src/ws/index.js'

interface User {
  id: number
  role: string
}

interface PostRow {
  id: number
  author: number
}
type Can = {
  post: { actions: 'read' | 'write' | 'edit'; subject: PostRow }
  audit: { actions: 'read' }
}
const { Permission, Access, decide } = definePermissions<Can>()

const users: Record<string, User> = {
  ada: { id: 1, role: 'editor' },
  bob: { id: 2, role: 'author' },
  eve: { id: 3, role: 'reader' },
}

/** The table of a database, which counts how often it is read. */
@Injectable()
class Grants {
  asked = 0
  down = false
  needs: unknown[] = []
  rows: Record<string, string[]> = {
    editor: ['post read', 'post write', 'post edit', 'any'],
    author: ['post read', 'post write', 'post edit'],
    reader: ['post read'],
  }

  async of(role: string): Promise<readonly string[]> {
    this.asked++
    if (this.down) throw new Error('the database is away')
    return this.rows[role] ?? []
  }
}

const byRole = (): PermissionRule<User> => {
  const grants = inject(Grants)
  return async (user) => {
    const has = await grants.of(user.role)
    return decide((need) => {
      grants.needs.push(need)
      if (!has.includes(`${need.resource} ${need.action}`)) return false
      // Without a record: some of them.
      return (
        need.resource !== 'post' || !need.subject || has.includes('any') || need.subject.author === user.id
      )
    })
  }
}

@Controller('posts')
@Permission('post', 'read')
class Posts {
  private access = inject(Access)
  private posts = new Map([[1, { id: 1, author: 2 }]])

  @Get()
  list() {
    return { ok: true }
  }

  @Permission('post', 'write')
  @Get('drafts')
  drafts() {
    return { ok: true }
  }

  @Permission('post', 'write')
  @Permission('audit', 'read')
  @Get('stacked')
  stacked() {
    return { ok: true }
  }

  // The rule about one record: its author may, and whoever may edit any.
  @Permission('post', 'edit')
  @Patch(':id')
  async edit(_input: Input, c: Context) {
    const post = this.posts.get(Number(c.req.param('id')))
    if (!post) throw new NotFoundException()
    const may = await this.access.of(c)
    may.require('post', 'edit', post)
    return { edited: post.id }
  }

  @Public()
  @Get('open')
  async open(_input: Input, c: Context) {
    const may = await this.access.of(c)
    const post = this.posts.get(1)!
    return { some: may.canSome('post', 'edit'), this: may.can('post', 'edit', post) }
  }

  @Public()
  @Get('asks')
  async asks(_input: Input, c: Context) {
    const may = await this.access.of(c)
    may.require('audit', 'read')
    return { ok: true }
  }

  @Public()
  @Get('missing')
  async missing(_input: Input, c: Context) {
    const may = await this.access.of(c)
    return { edited: may.can('post', 'edit', this.posts.get(99) as PostRow) }
  }
}

const plugin = (permissions: () => PermissionRule<User> = byRole) =>
  auth<User>({
    authenticator: () => ({
      challenge: 'Token',
      authenticate: (c) => users[c.req.header('x-token') ?? ''],
    }),
    roles: (user) => [user.role],
    permissions,
  })
const as = (token: string, method = 'GET') => ({ method, headers: { 'x-token': token } })
const build = (options: object = {}) =>
  createTestApp({ controllers: [Posts], plugins: [plugin()], requireGuards: true, ...options })

test('no caller is a 401, no permission a 403 that names none', async () => {
  const app = await build()

  const nobody = await app.request('/posts/drafts')
  expect(nobody.status).toBe(401)
  expect(nobody.headers.get('www-authenticate')).toBe('Token')
  expect(app.get(Grants).asked).toBe(0)

  const refused = await app.request('/posts/drafts', as('eve'))
  expect(refused.status).toBe(403)
  expect(await refused.json()).toEqual({ type: 'about:blank', title: 'Forbidden', status: 403 })

  expect((await app.request('/posts/drafts', as('bob'))).status).toBe(200)
})

test('the class and the method, and several decorators: all are needed', async () => {
  const app = await build()
  const { rows } = app.get(Grants)
  const status = async (path: string, user: string) => (await app.request(path, as(user))).status

  expect(await status('/posts/stacked', 'ada')).toBe(403)
  rows.editor!.push('audit read')
  expect(await status('/posts/stacked', 'ada')).toBe(200)
  rows.editor = ['post read', 'audit read']
  expect(await status('/posts/stacked', 'ada')).toBe(403)

  // The method's does not take the place of the class's: both are needed.
  rows.author = ['post write']
  expect(await status('/posts/drafts', 'bob')).toBe(403)
  rows.author = ['post read']
  expect(await status('/posts/drafts', 'bob')).toBe(403)
})

test('one record is asked about in the handler, and the rule gets it', async () => {
  const app = await build()
  const grants = app.get(Grants)
  const edit = async (user: string, id = 1) => (await app.request(`/posts/${id}`, as(user, 'PATCH'))).status
  expect(await edit('bob')).toBe(200) // the author
  // The decorator's question has no subject, not even an empty one.
  expect(grants.needs).toEqual([
    { resource: 'post', action: 'read' },
    { resource: 'post', action: 'edit' },
    { resource: 'post', action: 'edit', subject: { id: 1, author: 2 } },
  ])
  expect(Object.keys(grants.needs[1] as object)).not.toContain('subject')
  expect(await edit('ada')).toBe(200) // may edit any
  grants.rows.reader = ['post read', 'post edit']
  expect(await edit('eve')).toBe(403) // may edit some, and not this one
  expect(await edit('eve', 9)).toBe(404)
})

test('a public route may ask: everything is false for nobody, and `require` a 401', async () => {
  const app = await build()
  const open = async (user = '') => (await app.request('/posts/open', as(user))).json()
  expect(await open()).toEqual({ some: false, this: false })
  expect(await open('bob')).toEqual({ some: true, this: true })
  app.get(Grants).rows.reader = ['post edit']
  expect(await open('eve')).toEqual({ some: true, this: false })
  expect((await app.request('/posts/asks')).status).toBe(401)
  expect((await app.request('/posts/asks', as('eve'))).status).toBe(403)
})

test('a record that is missing is an error, and never the question about some record', async () => {
  const app = await build()
  expect((await app.request('/posts/missing', as('ada'))).status).toBe(500)
  expect(app.get(Grants).needs).toEqual([])
})

test('the rule is asked once for a request, and only when something needs it', async () => {
  @Controller('plain')
  class Plain {
    @Get()
    plain() {
      return { ok: true }
    }
  }
  const app = await build({ controllers: [Posts, Plain], guards: [SignedIn] })
  const grants = app.get(Grants)

  expect((await app.request('/plain', as('ada'))).status).toBe(200)
  expect(grants.asked).toBe(0)
  expect((await app.request('/posts/1', as('ada', 'PATCH'))).status).toBe(200)
  expect(grants.asked).toBe(1)
  // Not kept for the next request.
  grants.rows.editor = []
  expect((await app.request('/posts', as('ada'))).status).toBe(403)
})

test("requests at the same time each have their own caller's answer", async () => {
  // The first to ask gets its answer last.
  const waiting: Array<() => void> = []
  const app = await build({
    plugins: [
      plugin(() => async (user) => {
        await new Promise<void>((go) => {
          waiting.push(go)
          if (waiting.length === 3) for (const each of waiting.toReversed()) each()
        })
        return decide((need) => need.action === 'read' || user.role === 'editor')
      }),
    ],
  })
  const all = await Promise.all(
    ['ada', 'eve', 'bob'].map(async (user) => (await app.request('/posts/drafts', as(user))).status),
  )
  expect(all).toEqual([200, 403, 403])
})

test('only true passes: anything else is a refusal with a line in the log, and an error is a 500', async () => {
  let answer: () => unknown = () => true
  const lines: unknown[] = []
  const logger = {
    debug() {},
    info() {},
    warn() {},
    error: (message: string, fields: object) => lines.push([message, fields]),
  }
  const app = await build({
    logger,
    plugins: [plugin(() => () => decide((() => answer()) as unknown as () => boolean))],
  })
  const status = async () => (await app.request('/posts', as('ada'))).status
  expect(await status()).toBe(200)
  answer = () => false
  expect(await status()).toBe(403)
  expect(lines).toEqual([])

  const wrong: Array<[unknown, string]> = [
    [Promise.resolve(true), 'a promise'],
    [undefined, 'undefined'],
    [null, 'null'],
    [1, 'number'],
    ['true', 'string'],
    [['post read'], 'object'],
    [new Boolean(true), 'object'],
    [() => true, 'function'],
  ]
  for (const [value, answered] of wrong) {
    answer = () => value
    expect(await status(), answered).toBe(403)
    expect(lines.pop()).toEqual([
      'The `permissions` rule did not answer true or false, so the caller was refused',
      { resource: 'post', action: 'read', answered },
    ])
  }
  // A promise that fails later does not end the process: Vitest fails for an unhandled one.
  answer = () => Promise.reject(new Error('later'))
  expect(await status()).toBe(403)

  answer = () => {
    throw new Error('a mistake')
  }
  expect(await status()).toBe(500)
})

test('a rule that fails, or that returns nothing to ask, is a 500', async () => {
  const app = await build()
  app.get(Grants).down = true
  expect((await app.request('/posts', as('ada'))).status).toBe(500)

  for (const rule of [() => true, () => undefined, () => ['post read'], async () => true]) {
    let said = ''
    const logger = {
      debug() {},
      info() {},
      warn() {},
      error: (_message: string, fields?: { error?: unknown }) => {
        said = String(fields?.error)
      },
    }
    const broken = await build({
      logger,
      plugins: [plugin(() => rule as unknown as PermissionRule<User>)],
    })
    expect((await broken.request('/posts', as('ada'))).status).toBe(500)
    expect(said).toMatch(/`permissions` has to return what decides/)
  }
})

test('a mounted router takes the guard of a permission', async () => {
  const router = new Hono().get('/list', (c) => c.text('ok'))
  const app = await build({ mount: [{ path: 'all', router, guards: [Permission('post', 'write').guard] }] })
  const status = async (user = '') => (await app.request('/all/list', as(user))).status
  expect([await status(), await status('eve'), await status('bob')]).toEqual([401, 403, 200])
  await expect(
    build({
      plugins: [],
      controllers: [],
      mount: [{ path: 'x', router, guards: [Permission('post', 'read').guard] }],
    }),
  ).rejects.toThrow(/there is no authenticator/)
})

test('a subclass keeps the permission of its base class, and of a method it replaces', async () => {
  @Permission('post', 'read')
  abstract class Base {
    @Permission('post', 'write')
    @Get()
    list(): unknown {
      return { ok: true }
    }
  }
  @Controller('sub')
  @Permission('audit', 'read')
  class Sub extends Base {
    override list() {
      return { ok: true }
    }
  }
  const app = await build({ controllers: [Sub] })
  const { rows } = app.get(Grants)
  const all = ['post read', 'post write', 'audit read']
  for (const missing of all) {
    rows.reader = all.filter((one) => one !== missing)
    expect((await app.request('/sub', as('eve'))).status, missing).toBe(403)
  }
  rows.reader = all
  expect((await app.request('/sub', as('eve'))).status).toBe(200)
})

test('one rule for the callers of several authenticators', async () => {
  type Machine = { machine: string }
  const app = await build({
    plugins: [
      auth<User | Machine>({
        authenticator: () =>
          firstOf(
            { has: (c) => c.req.header('x-key') !== undefined, authenticate: () => ({ machine: 'printer' }) },
            { authenticate: (c) => users[c.req.header('x-token') ?? ''] },
          ),
        permissions: () => (caller, c) =>
          decide((need) =>
            'machine' in caller
              ? need.action === 'read' && c.req.header('x-key') === 'all'
              : caller.role === 'editor',
          ),
      }),
    ],
  })
  const status = async (headers: Record<string, string>, path = '/posts') =>
    (await app.request(path, { headers })).status
  expect(await status({ 'x-key': 'all' })).toBe(200)
  expect(await status({ 'x-key': 'none' })).toBe(403)
  expect(await status({ 'x-key': 'all', 'x-token': 'ada' }, '/posts/drafts')).toBe(403)
  expect(await status({ 'x-token': 'ada' }, '/posts/drafts')).toBe(200)
})

test('with @Roles() both are needed', async () => {
  @Controller('both')
  class Both {
    @Roles('editor')
    @Permission('audit', 'read')
    @Get()
    both() {
      return { ok: true }
    }
  }
  const app = await build({ controllers: [Both], guards: [SignedIn, RolesGuard] })
  const { rows } = app.get(Grants)
  expect((await app.request('/both', as('ada'))).status).toBe(403)
  rows.reader = ['audit read']
  expect((await app.request('/both', as('eve'))).status).toBe(403)
  rows.editor = ['audit read']
  expect((await app.request('/both', as('ada'))).status).toBe(200)
})

test('what is forgotten stops the boot', async () => {
  await expect(build({ plugins: [] })).rejects.toThrow(/there is no authenticator/)
  await expect(
    build({ plugins: [auth<User>({ authenticator: () => ({ authenticate: () => null }) })] }),
  ).rejects.toThrow(/@Permission\(\) is used, but nothing says what a caller may do/)
  // Only the test's caller, without the app's plugins.
  await expect(build({ plugins: [], overrides: [signedInAs(users.ada)] })).rejects.toThrow(
    /give createTestApp the app's `plugins` too/,
  )

  @Controller()
  class Contradiction {
    @Public()
    @Permission('post', 'write')
    @Get('x')
    x() {}
  }
  await expect(build({ controllers: [Contradiction] })).rejects.toThrow(
    /@Public\(\) takes off the guard Permission\(post, write\)/,
  )

  @Public()
  @Controller()
  class PublicClass {
    @Permission('audit', 'read')
    @Get('x')
    x() {}
  }
  await expect(build({ controllers: [PublicClass] })).rejects.toThrow(
    /takes off the guard Permission\(audit, read\)/,
  )

  const loose = Permission as unknown as (...names: unknown[]) => unknown
  for (const names of [[], ['post'], ['post', ''], ['', 'read'], [undefined, 'read'], ['post', 'read', {}]]) {
    expect(() => loose(...names)).toThrow(/takes a resource and an action/)
  }
})

test('signedInAs keeps the rule, and the route table names the permissions', async () => {
  const app = await build({ overrides: [signedInAs(users.bob)] })
  expect((await app.request('/posts/drafts')).status).toBe(200)
  expect((await app.request('/posts/stacked')).status).toBe(403)

  // For a test over every route: by its field, and not by its name.
  const drafts = app.routes().find((route) => route.path === '/posts/drafts')!
  expect(drafts.guards.map((guard) => (guard as { name: string }).name)).toEqual([
    'Permission(post, read)',
    'Permission(post, write)',
  ])
  expect(drafts.guards.flatMap((guard) => ('permission' in guard ? [guard.permission] : []))).toEqual([
    { resource: 'post', action: 'read' },
    { resource: 'post', action: 'write' },
  ])
})

test('paths without a route ask the permission of the controller', async () => {
  const app = await build({ guardUnknownPaths: true })
  expect((await app.request('/posts/no/such')).status).toBe(401)
  app.get(Grants).rows.reader = []
  expect((await app.request('/posts/no/such', as('eve'))).status).toBe(403)
  expect((await app.request('/posts/no/such', as('ada'))).status).toBe(404)
})

test('the OpenAPI document has the 401, the 403 and the security of the route', async () => {
  const app = await build({
    plugins: [
      plugin(),
      openapi({
        info: { title: 'Posts', version: '1.0.0' },
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
        security: [{ bearer: [] }],
        public: true,
      }),
    ],
  })
  const { paths } = (await (await app.request('/openapi.json')).json()) as { paths: Record<string, any> }
  expect(paths['/posts/drafts'].get.security).toEqual([{ bearer: [] }])
  expect(Object.keys(paths['/posts/drafts'].get.responses)).toEqual(expect.arrayContaining(['401', '403']))
  expect(paths['/posts/open'].get.responses['403']).toBeUndefined()
})

test('a socket is refused before it opens, and a tool as the route is', async () => {
  @Controller()
  class Others {
    @Permission('post', 'write')
    @Socket('live')
    live() {}

    @Permission('post', 'write')
    @Tool({ description: 'The drafts' })
    @Get('tool')
    tool() {
      return { ok: true }
    }
  }
  const app = await build({
    controllers: [Others],
    plugins: [
      auth<User>({
        authenticator: () => ({ authenticate: (c) => users[c.req.header('authorization') ?? ''] }),
        permissions: byRole,
      }),
      sockets(),
      mcp({ name: 'posts', version: '1.0.0', public: true }),
    ],
  })
  const headers = (user: string) => ({ headers: { authorization: user } })
  await expect(connect(app, '/live')).rejects.toMatchObject({ status: 401 })
  await expect(connect(app, '/live', headers('eve'))).rejects.toMatchObject({ status: 403 })
  const socket = await connect(app, '/live', headers('bob'))
  socket.close()

  const call = async (user: string) => {
    const answer = await app.request('/mcp', {
      method: 'POST',
      headers: {
        authorization: user,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'others_tool', arguments: {} },
      }),
    })
    return answer.text()
  }
  expect(await call('eve')).toContain('"isError":true')
  expect(await call('bob')).not.toContain('"isError":true')
  await app.close()
})

test('on an open socket the permissions are read again with each call, and for a request once', async () => {
  @Controller()
  class Live {
    private access: PermissionChecks<Can> = inject(Access)

    @Permission('post', 'write')
    @Socket('live', { receive: { ask: z.undefined() }, send: { may: z.boolean() } })
    async live(_input: unknown, socket: { c: Context; send(event: 'may', data: boolean): unknown }) {
      await this.access.of(socket.c)
      return {
        ask: async () => {
          const may = await this.access.of(socket.c)
          socket.send('may', may.canSome('post', 'write'))
        },
      }
    }
  }
  const app = await build({ controllers: [Live], plugins: [plugin(), sockets()] })
  const grants = app.get(Grants)
  const socket = await connect(app, '/live', as('bob'))
  // The guard and the method, before the socket is open.
  expect(grants.asked).toBe(1)
  socket.send('ask')
  expect(await socket.next('may')).toMatchObject({ data: true })
  grants.rows.author = []
  socket.send('ask')
  expect(await socket.next('may')).toMatchObject({ data: false })
  expect(grants.asked).toBe(3)
  await app.close()
})

test('an open stream asks again too, and until its first event it is the request', async () => {
  @Controller()
  class Feed {
    private access: PermissionChecks<Can> = inject(Access)

    @Permission('post', 'write')
    @Get('feed')
    @Sse()
    async *feed(_input: Input, c: Context) {
      const now = async () => (await this.access.of(c)).canSome('post', 'write')
      yield await now()
      yield await now()
      grants.rows.author = []
      yield await now()
    }
  }
  const app = await build({ controllers: [Feed] })
  const grants = app.get(Grants)
  const text = await (await app.request('/feed', as('bob'))).text()
  expect(text.match(/data: \w+/g)).toEqual(['data: true', 'data: true', 'data: false'])
  // The guard and the first event together, then each event.
  expect(grants.asked).toBe(3)
})

/** Sessions that can end while a socket or a stream is open. */
const sessionsApp = async (more: Partial<Authenticator<User>> = {}) => {
  const sessions = new Map([['s-bob', { id: 2, role: 'editor' }]])
  const asked: string[] = []
  @Controller()
  class Live {
    private access: PermissionChecks<Can> = inject(Access)

    @UseGuards(SignedIn)
    @Socket('live', { receive: { ask: z.undefined() }, send: { may: z.boolean(), refused: z.number() } })
    live(
      _input: unknown,
      socket: { c: Context; send(event: 'may' | 'refused', data: boolean | number): unknown },
    ) {
      return {
        ask: async () => {
          const may = await this.access.of(socket.c)
          try {
            may.require('audit', 'read')
            socket.send('may', true)
          } catch (error) {
            socket.send('refused', (error as { status: number }).status)
          }
        },
      }
    }

    @UseGuards(SignedIn)
    @Get('feed')
    @Sse()
    async *feed(_input: Input, c: Context) {
      const now = async () => (await this.access.of(c)).can('audit', 'read')
      yield await now()
      yield await now()
      sessions.get('s-bob')!.role = 'reader'
      yield await now()
      sessions.clear()
      yield await now()
    }
  }
  const app = await createTestApp({
    controllers: [Live],
    plugins: [
      auth<User>({
        authenticator: () => {
          const own: SelectiveAuthenticator<User> = {
            has: () => true,
            authenticate: (c) => {
              const id = c.req.header('authorization') ?? ''
              asked.push(id)
              // One that renews what it found, as sessions in cookies do.
              c.header('set-cookie', `session=${id}`, { append: true })
              const found = sessions.get(id)
              return found ? { ...found } : null
            },
            ...more,
          }
          return firstOf(own, own)
        },
        permissions: () => (user) => decide(() => user.role === 'editor'),
      }),
      sockets(),
    ],
  })
  return { app, sessions, asked }
}

test('on an open socket the caller is found again: a changed role, and a session that has ended', async () => {
  const { app, sessions, asked } = await sessionsApp()
  const socket = await connect(app, '/live', { headers: { authorization: 's-bob' } })
  expect(asked.length).toBe(1)
  socket.send('ask')
  expect(await socket.next('may')).toMatchObject({ data: true })
  expect(asked.length).toBe(2)
  sessions.get('s-bob')!.role = 'reader'
  socket.send('ask')
  expect(await socket.next('refused')).toMatchObject({ data: 403 })
  sessions.clear()
  socket.send('ask')
  expect(await socket.next('refused')).toMatchObject({ data: 401 })
  await app.close()
})

test('credentials that count once are not used again on an open socket', async () => {
  const { app, sessions, asked } = await sessionsApp({ once: () => true })
  const socket = await connect(app, '/live', { headers: { authorization: 's-bob' } })
  sessions.clear()
  socket.send('ask')
  expect(await socket.next('may')).toMatchObject({ data: true })
  expect(asked.length).toBe(1)
  await app.close()
})

test('over HTTP an open stream finds the caller again, also with an authenticator that sets a cookie', async () => {
  const { app } = await sessionsApp()
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  try {
    const answer = await fetch(`http://127.0.0.1:${server.port}/feed`, {
      headers: { authorization: 's-bob' },
    })
    expect((await answer.text()).match(/data: \w+/g)).toEqual([
      'data: true',
      'data: true',
      'data: false',
      'data: false',
    ])
  } finally {
    await server.close()
  }
})

test('cookies that are set after the answer has begun do not pile up', async () => {
  let kept: Context | undefined
  @Controller()
  class Live {
    private access: PermissionChecks<Can> = inject(Access)

    @Get('feed')
    @Sse()
    async *feed(_input: Input, c: Context) {
      kept = c
      c.header('set-cookie', 'theme=dark', { append: true })
      yield 0
      for (let i = 1; i < 50; i++) {
        await Promise.all([this.access.of(c), this.access.of(c)])
        yield c.res.headers.getSetCookie().length
      }
    }

    @Socket('live', { receive: { ask: z.undefined() }, send: { cookies: z.number() } })
    live(_input: unknown, socket: { c: Context; send(event: 'cookies', data: number): unknown }) {
      return {
        ask: async () => {
          await this.access.of(socket.c)
          await this.access.of(socket.c)
          socket.send('cookies', socket.c.res.headers.getSetCookie().length)
        },
      }
    }
  }
  const app = await createTestApp({
    controllers: [Live],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate: (c) => {
            c.header('set-cookie', 'session=1', { append: true })
            return users.bob
          },
        }),
        permissions: () => () => decide(() => true),
      }),
      sockets(),
    ],
  })
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  try {
    const answer = await fetch(`http://127.0.0.1:${server.port}/feed`)
    expect(answer.headers.getSetCookie()).toContain('theme=dark')
    await answer.text()
    // Those of the first questions may be there: the answer had not left yet.
    expect(kept!.res.headers.getSetCookie().length).toBeLessThan(5)
    const socket = await connect(app, '/live')
    socket.send('ask')
    expect(await socket.next('cookies')).toMatchObject({ data: 0 })
  } finally {
    await server.close()
  }
})

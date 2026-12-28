// Guards, roles and `@Public()` on a field.
import { buildSchema, GraphQLError, GraphQLObjectType, GraphQLSchema, GraphQLString } from 'graphql'
import { type Context, Hono } from 'hono'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { auth, definePermissions, RolesGuard, SignedIn } from '../../src/auth/index.js'
import { behindGuards, type FieldResolver } from '../../src/graphql/fields.js'
import {
  type GraphqlOptions,
  graphql,
  graphqlFields,
  Mutation,
  Query,
  ResolveField,
  Resolver,
  Subscription,
} from '../../src/graphql/index.js'
import { Idempotent } from '../../src/idempotency/index.js'
import {
  App,
  type AppOptions,
  BodyLimit,
  createApp,
  createDecorator,
  type ExecutionContext,
  ForbiddenException,
  type GuardFunction,
  Injectable,
  inject,
  type LogFields,
  NotFoundException,
  Public,
  Roles,
  Scope,
  UnauthorizedException,
  Use,
  UseGuards,
} from '../../src/index.js'
import { RateLimit } from '../../src/rate-limit/index.js'
import { webhookSignature } from '../../src/webhooks/index.js'

let ran: string[] = []
beforeEach(() => {
  ran = []
})

/** A guard that notes that it ran. */
const guard =
  (name: string, answer = true): GuardFunction =>
  () => {
    ran.push(name)
    return answer
  }
function throws(error: unknown): GuardFunction {
  return () => {
    throw error
  }
}

/** An endpoint without guards in front, unless `options` says otherwise. */
const boot = (
  resolvers: NonNullable<GraphqlOptions['resolvers']>,
  text: string,
  options: Partial<GraphqlOptions> = {},
  appOptions: AppOptions = {},
) =>
  createApp({
    logger: false,
    ...appOptions,
    plugins: [
      graphql({ schema: buildSchema(text), resolvers, public: true, ...options }),
      ...(appOptions.plugins ?? []),
    ],
  })

interface Answer {
  data: Record<string, unknown> | null
  errors?: Array<{ message: string; path: unknown[]; extensions?: Record<string, unknown> }>
}
async function ask(app: App, query: string, headers: Record<string, string> = {}) {
  const response = await app.request('/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ query }),
  })
  return { status: response.status, body: (await response.json()) as Answer }
}

/** `Mutation.open`, without a guard. */
@Resolver()
class Opens {
  @Mutation()
  open() {
    return {}
  }
}

const AB = 'type Query { a: String, b: String }'

describe('a refusal', () => {
  const refusing = (refuses: GuardFunction, appOptions?: AppOptions) => {
    @Resolver()
    class Some {
      @Query()
      @UseGuards(refuses)
      a() {
        ran.push('method')
        return 'a'
      }
      @Query()
      b() {
        return 'b'
      }
    }
    return boot([Some], AB, {}, appOptions)
  }

  test.each<[GuardFunction, string, object]>([
    [() => false, 'Forbidden', { code: 'FORBIDDEN', status: 403 }],
    [throws(new ForbiddenException('Not you')), 'Not you', { code: 'FORBIDDEN', status: 403 }],
    [throws(new UnauthorizedException('Sign in')), 'Sign in', { code: 'UNAUTHENTICATED', status: 401 }],
    [throws(new GraphQLError('Mine', { extensions: { code: 'MINE' } })), 'Mine', { code: 'MINE' }],
  ])('is the error of that field, and the others are answered: %#', async (refuses, message, extensions) => {
    const { status, body } = await ask(await refusing(refuses), '{ a b }')
    expect(status).toBe(200)
    expect(body).toEqual({
      data: { a: null, b: 'b' },
      errors: [{ message, path: ['a'], locations: [{ line: 1, column: 3 }], extensions }],
    })
    expect(ran).toEqual([])
  })

  test('a guard that fails is an internal error with one line in the log', async () => {
    const lines: Array<[string, LogFields | undefined]> = []
    const none = () => {}
    const logger = {
      debug: none,
      info: none,
      warn: none,
      error: (message: string, fields?: LogFields) => void lines.push([message, fields]),
    }
    const app = await refusing(throws(new Error('secret')), { logger })
    const { body } = await ask(app, '{ a b }')
    expect(body).toMatchObject({
      data: { a: null, b: 'b' },
      errors: [{ message: 'Internal error', path: ['a'], extensions: { code: 'INTERNAL' } }],
    })
    expect(JSON.stringify(body)).not.toContain('secret')
    expect(lines).toEqual([['Unhandled error', expect.objectContaining({ field: 'Query.a' })]])
  })

  test('goes through mapError', async () => {
    class Missing extends Error {}
    const mapError = (error: unknown) =>
      error instanceof Missing ? new NotFoundException('No account') : undefined
    const { body } = await ask(await refusing(throws(new Missing()), { mapError }), '{ a }')
    expect(body.errors).toMatchObject([{ message: 'No account', extensions: { code: 'NOT_FOUND' } }])
  })

  test('of a field that is not nullable empties the object around it', async () => {
    @Resolver()
    class Some {
      @Query()
      @UseGuards(guard('no', false))
      sure() {}
      @Query()
      b() {
        return 'b'
      }
    }
    const app = await boot([Some], 'type Query { sure: String!, b: String }')
    expect((await ask(app, '{ sure b }')).body.data).toBeNull()
    expect(graphqlFields(app).map(({ name, nullable }) => [name, nullable])).toEqual([
      ['sure', false],
      ['b', true],
    ])
  })
})

describe('when guards run', () => {
  test('fieldGuards, the class, the method, and then the method itself', async () => {
    @Resolver('Row')
    @UseGuards(guard('class'))
    class Some {
      @Query()
      @UseGuards(guard('method'), guard('method 2'))
      a() {
        ran.push('a')
        return 'a'
      }
      @Query()
      rows() {
        return [{ id: 1 }]
      }
      @ResolveField()
      @UseGuards(guard('row'))
      secret() {
        return 'x'
      }
    }
    const app = await boot([Some], 'type Row { secret: String } type Query { a: String, rows: [Row] }', {
      fieldGuards: [guard('field')],
    })
    expect((await ask(app, '{ a }')).body).toEqual({ data: { a: 'a' } })
    expect(ran).toEqual(['field', 'class', 'method', 'method 2', 'a'])

    ran = []
    expect((await ask(app, '{ rows { secret } }')).body).toEqual({ data: { rows: [{ secret: 'x' }] } })
    // `fieldGuards` are for the root fields.
    expect(ran).toEqual(['field', 'class', 'class', 'row'])
  })

  test('once for a request and a field, for 1,000 rows and for aliases', async () => {
    let allowed = true
    @Resolver('Row')
    class Some {
      @Query()
      rows() {
        return Array.from({ length: 1000 }, (_, id) => ({ id }))
      }
      @Query()
      @UseGuards(guard('a'))
      a() {
        return 'a'
      }
      @ResolveField()
      @UseGuards(async () => {
        ran.push('secret')
        return allowed
      })
      secret(row: { id: number }) {
        return `s${row.id}`
      }
    }
    const app = await boot(
      [Some],
      'type Row { id: Int, secret: String } type Query { a: String, rows: [Row] }',
    )
    const { body } = await ask(app, '{ rows { secret } }')
    expect(body.errors).toBeUndefined()
    expect((body.data!.rows as Array<{ secret: string }>)[999]).toEqual({ secret: 's999' })
    expect(ran).toEqual(['secret'])

    allowed = false
    const refused = await ask(app, '{ rows { secret } }')
    expect(refused.body.errors).toHaveLength(1000)
    expect(refused.body.errors![999]).toMatchObject({
      path: ['rows', 999, 'secret'],
      extensions: { code: 'FORBIDDEN' },
    })
    expect(ran).toEqual(['secret', 'secret'])

    ran = []
    expect((await ask(app, '{ x: a y: a z: a }')).body.data).toEqual({ x: 'a', y: 'a', z: 'a' })
    expect(ran).toEqual(['a'])
  })

  test('in a mutation after the field before it, and a refusal does not stop the next', async () => {
    @Resolver()
    class Some {
      @Query()
      a() {}
      @Mutation()
      async first(_args: unknown, c: Context) {
        await new Promise((resolve) => setTimeout(resolve, 5))
        c.set('session', 'ada')
        ran.push('first')
        return 'first'
      }
      @Mutation()
      @UseGuards((context: ExecutionContext) => {
        ran.push(`guard sees ${context.c.get('session')}`)
        return context.c.get('session') === 'ada'
      })
      second() {
        return 'second'
      }
    }
    const app = await boot([Some], 'type Query { a: String } type Mutation { first: String, second: String }')
    expect((await ask(app, 'mutation { first second }')).body).toEqual({
      data: { first: 'first', second: 'second' },
    })
    expect(ran).toEqual(['first', 'guard sees ada'])

    const other = await ask(app, 'mutation { second first }')
    expect(other.body.data).toEqual({ second: null, first: 'first' })
    expect(other.body.errors).toHaveLength(1)
  })

  test('again for each field of a mutation, which may have changed what they read', async () => {
    let admin = true
    const isAdmin: GuardFunction = async () => {
      ran.push('admin?')
      return admin
    }
    @Resolver('Row')
    class Some {
      @Query()
      row() {
        return {}
      }
      @Mutation()
      @UseGuards(isAdmin)
      act() {
        return {}
      }
      @Mutation()
      resign() {
        admin = false
        return 'done'
      }
      @ResolveField()
      @UseGuards(isAdmin)
      secret() {
        return 'secret'
      }
    }
    const app = await boot(
      [Some],
      'type Row { secret: String } type Query { row: Row } type Mutation { act: Row, open: Row, resign: String }',
      { resolvers: [Some, Opens] },
    )
    const query = 'mutation { a: act { x: secret y: secret } resign b: act { secret } c: open { secret } }'
    const { body } = await ask(app, query)
    expect(body.data).toEqual({
      a: { x: 'secret', y: 'secret' },
      resign: 'done',
      b: null,
      c: { secret: null },
    })
    expect(body.errors?.map(({ path, extensions }) => [path.join('.'), extensions?.code])).toEqual([
      ['b', 'FORBIDDEN'],
      ['c.secret', 'FORBIDDEN'],
    ])
    // Inside of one field they are asked once: twice for `a`, and once for each of the two others.
    expect(ran).toEqual(['admin?', 'admin?', 'admin?', 'admin?'])
  })

  test('again, also when a guard of the field before answers late', async () => {
    let answer = () => {}
    let answered = () => {}
    const slow = new Promise<void>((resolve) => {
      answer = resolve
    })
    const passed = new Promise<void>((resolve) => {
      answered = resolve
    })
    let admin = true
    @Resolver('Row')
    class Some {
      @Query()
      row() {}
      @Mutation()
      open() {
        return {}
      }
      @Mutation()
      async resign() {
        admin = false
        answer()
        await passed
        return {}
      }
      @ResolveField()
      async fails() {
        throw new Error('no')
      }
      @ResolveField()
      @UseGuards(async () => {
        const was = admin
        await slow
        setTimeout(answered)
        return was
      })
      secret() {
        return 'secret'
      }
    }
    // `fails` empties the whole field while the guard of `secret` still runs. It passes while `resign` runs.
    const text =
      'type Row { secret: String, fails: Int! } type Query { row: Row } type Mutation { open: Row, resign: Row }'
    const { body } = await ask(
      await boot([Some], text),
      'mutation { open { secret fails } resign { secret } }',
    )
    expect(body.data).toEqual({ open: null, resign: { secret: null } })
  })

  test('not for a query that is refused by a limit', async () => {
    @Resolver('Row')
    class Some {
      @Query()
      rows() {
        return []
      }
      @ResolveField()
      next() {}
    }
    const text = 'type Row { next: Row, id: Int } type Query { rows: Row }'
    const fieldGuards = [guard('field', false)]
    const deep = await boot([Some], text, { fieldGuards, maxDepth: 2 })
    expect((await ask(deep, '{ rows { next { id } } }')).status).toBe(422)
    const costly = await boot([Some], text, { fieldGuards, cost: { max: 2 } })
    expect((await ask(costly, '{ rows { next { id } } }')).status).toBe(422)
    expect(ran).toEqual([])
  })

  test('a field without guards keeps its resolver, and a value stays no promise', () => {
    const resolver: FieldResolver = () => 'now'
    const info = { endpoint: 'graphql', type: 'Query', name: 'a', resolver: undefined }
    const row = {
      info: { ...info, handlerName: 'a', guards: [], public: false, nullable: true },
      ask: undefined,
    }
    expect(behindGuards(row, resolver)).toBe(resolver)
    expect(resolver(undefined, {}, {} as Context, {} as never)).toBe('now')
  })
})

describe('what a guard sees', () => {
  const Plan = createDecorator<string>()
  const Region = createDecorator<string>()

  test('the field, the metadata, the class, the method, and the context of the resolver', async () => {
    const seen: ExecutionContext[] = []
    const looks: GuardFunction = (context) => {
      seen.push(context)
      return true
    }
    let c: Context | undefined
    @Resolver()
    @UseGuards(looks)
    @Plan('free')
    @Region('eu')
    class Some {
      @Query('a')
      @Plan('pro')
      answer(_args: unknown, context: Context) {
        c = context
        return 'a'
      }
    }
    @Injectable()
    class ByName {
      b = () => 'b'
    }
    const app = await boot([Some, ByName], AB, { fieldGuards: [looks] }, { prefix: 'api' })
    await app.request('/api/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"query":"{ a b }"}',
    })
    const first = seen[0]!
    const second = seen.find(({ field }) => field?.name === 'b')!
    expect(first.c).toBe(c)
    expect(first.field).toEqual({ type: 'Query', name: 'a' })
    expect([first.getMetadata(Plan.KEY), first.getMetadata(Region.KEY)]).toEqual(['pro', 'eu'])
    expect(first.getClass()).toBe(Some)
    expect(first.getHandler()).toBe(Some.prototype.answer)
    expect(first.route).toMatchObject({ method: 'POST', path: '/api/graphql', handlerName: 'answer' })
    expect(second.getClass()).toBe(ByName)
    expect(second.getHandler()).toBe(app.container.resolve(ByName).b)
  })

  interface User {
    roles: string[]
  }
  const { Permission, decide } = definePermissions<{ row: { actions: 'read' } }>()
  const users: Record<string, User> = { ada: { roles: ['admin'] }, bob: { roles: [] } }
  const signIn = auth<User>({
    authenticator: () => ({ authenticate: (c) => users[c.req.header('x-user') ?? ''] }),
    roles: (user) => user.roles,
    permissions: () => (user) => decide(() => user.roles.includes('admin')),
  })

  test('SignedIn, RolesGuard and @Permission() work as on a route', async () => {
    @Resolver()
    @Roles('admin')
    class Admin {
      @Query()
      a() {
        return 'a'
      }
      @Query()
      @Roles('nobody')
      b() {
        return 'b'
      }
    }
    const app = await boot([Admin], AB, { fieldGuards: [SignedIn, RolesGuard] }, { plugins: [signIn] })
    const codes = async (user: string) =>
      (await ask(app, '{ a b }', { 'x-user': user })).body.errors?.map(({ path, extensions }) => [
        path[0],
        extensions!.code,
      ])
    expect(await codes('ada')).toEqual([['b', 'FORBIDDEN']])
    expect(await codes('bob')).toEqual([
      ['a', 'FORBIDDEN'],
      ['b', 'FORBIDDEN'],
    ])
    expect(await codes('')).toEqual([
      ['a', 'UNAUTHENTICATED'],
      ['b', 'UNAUTHENTICATED'],
    ])
  })

  test('the caller is looked up once for a mutation, though its guards are asked for each field', async () => {
    const looked = vi.fn(async (c: Context) => ({ id: c.req.header('x-user')! }))
    @Resolver()
    @UseGuards(guard('asked'), SignedIn)
    class Some {
      @Query()
      a() {}
      @Mutation()
      act() {
        return 'done'
      }
    }
    const app = await boot(
      [Some],
      'type Query { a: String } type Mutation { act: String }',
      {},
      { plugins: [auth({ authenticator: () => ({ authenticate: looked }) })] },
    )
    const { body } = await ask(app, 'mutation { x: act y: act z: act }', { 'x-user': 'ada' })
    expect(body).toEqual({ data: { x: 'done', y: 'done', z: 'done' } })
    expect(ran).toEqual(['asked', 'asked', 'asked'])
    expect(looked).toHaveBeenCalledTimes(1)
  })

  test('a permission is asked again for each field of a mutation, and the caller is not', async () => {
    const { Permission, Access, decide } = definePermissions<{ book: { actions: 'remove' } }>()
    const rights = new Set(['ada'])
    let rules = 0
    @Resolver()
    class Some {
      private access = inject(Access)
      @Query()
      async may(_args: unknown, c: Context) {
        return (await this.access.of(c)).can('book', 'remove')
      }
      @Mutation()
      @Permission('book', 'remove')
      async removeBook(_args: unknown, c: Context) {
        return (await this.access.of(c)).can('book', 'remove')
      }
      @Mutation()
      resign() {
        return rights.delete('ada')
      }
    }
    const looked = vi.fn(async () => ({ id: 'ada' }))
    const app = await boot(
      [Some],
      'type Query { may: Boolean } type Mutation { removeBook: Boolean, resign: Boolean }',
      {},
      {
        plugins: [
          auth<{ id: string }>({
            authenticator: () => ({ authenticate: looked }),
            permissions:
              () =>
              async ({ id }) => {
                rules++
                const has = rights.has(id)
                return decide(() => has)
              },
          }),
        ],
      },
    )
    // Inside of one field the guard and the method share the answer.
    expect((await ask(app, 'mutation { removeBook }')).body).toEqual({ data: { removeBook: true } })
    expect((await ask(app, '{ x: may y: may }')).body.data).toEqual({ x: true, y: true })
    expect(rules).toBe(2)

    looked.mockClear()
    const { body } = await ask(app, 'mutation { a: removeBook resign b: removeBook }')
    expect(body.data).toEqual({ a: true, resign: true, b: null })
    expect(body.errors).toMatchObject([{ path: ['b'], extensions: { code: 'FORBIDDEN' } }])
    expect(looked).toHaveBeenCalledTimes(1)
  })

  test('a permission on a field', async () => {
    @Resolver()
    class Rows {
      @Query()
      @Permission('row', 'read')
      a() {
        return 'a'
      }
      @Query()
      b() {
        return 'b'
      }
    }
    const app = await boot([Rows], AB, {}, { plugins: [signIn] })
    expect((await ask(app, '{ a b }', { 'x-user': 'ada' })).body).toEqual({ data: { a: 'a', b: 'b' } })
    expect((await ask(app, '{ a b }', { 'x-user': 'bob' })).body).toMatchObject({
      data: { a: null, b: 'b' },
      errors: [{ extensions: { code: 'FORBIDDEN' } }],
    })
  })

  test('a request-scoped guard shares the scope of the request with the method', async () => {
    const ended: number[] = []
    let made = 0
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {
      id = ++made
      onRequestEnd() {
        ended.push(this.id)
        ran.push('end')
      }
    }
    @Injectable({ scope: Scope.REQUEST })
    class ScopedGuard {
      private own = inject(PerRequest)
      canActivate() {
        ran.push(`guard ${this.own.id}`)
        return true
      }
    }
    @Resolver()
    class Some {
      private app = inject(App)
      @Query()
      @UseGuards(ScopedGuard)
      a(_args: unknown, c: Context) {
        ran.push(`method ${this.app.resolve(PerRequest, c).id}`)
        return 'a'
      }
    }
    const app = await boot([Some], 'type Query { a: String }')
    await ask(app, '{ a }')
    await ask(app, '{ a }')
    expect(ran).toEqual(['guard 1', 'method 1', 'end', 'guard 2', 'method 2', 'end'])
    expect(ended).toEqual([1, 2])
  })
})

describe('@Public()', () => {
  test('takes off fieldGuards and the guards of the class', async () => {
    @Resolver()
    @UseGuards(guard('class', false))
    class Some {
      @Query()
      @Public()
      a() {
        return 'a'
      }
      @Query()
      b() {}
    }
    const app = await boot([Some], AB, { fieldGuards: [guard('field')] })
    expect((await ask(app, '{ a }')).body).toEqual({ data: { a: 'a' } })
    expect(ran).toEqual([])
    expect((await ask(app, '{ b }')).body.errors).toHaveLength(1)
  })

  test('stops the boot where it would not open the field, or takes off what was meant', async () => {
    @Resolver()
    class Open {
      @Query()
      @Public()
      a() {}
    }
    @Resolver()
    class WithGuard {
      @Query()
      @Public()
      @UseGuards(guard('no', false))
      a() {}
    }
    @Resolver()
    class WithRoles {
      @Query()
      @Public()
      @Roles('admin')
      a() {}
    }
    abstract class Base {
      @Query()
      @Public()
      a() {}
    }
    @Resolver()
    @UseGuards(guard('no', false))
    class Below extends Base {}
    @Resolver()
    class Again extends Base {
      @Query()
      override a() {}
    }
    const text = 'type Query { a: String }'
    await expect(boot([Open], text, { public: false })).rejects.toThrow(
      /Open\.a is @Public\(\), but the guards of the endpoint have run already/,
    )
    await expect(boot([WithGuard], text)).rejects.toThrow('@Public() takes off the guard')
    await expect(boot([WithRoles], text)).rejects.toThrow("@Public() takes off @Roles('admin')")
    await expect(boot([Below], text)).rejects.toThrow('Below.a is @Public() in a base class')
    // One that is decorated again says it again.
    const app = await boot([Again], text, { fieldGuards: [guard('field', false)] })
    expect(graphqlFields(app)).toMatchObject([{ public: false }])
  })
})

describe('requireGuards', () => {
  const required = { requireGuards: true }

  test('asks each field for a guard or @Public(), where the endpoint is public', async () => {
    @Resolver('Row')
    class Some {
      @Query()
      a() {}
      @Query()
      @Public()
      b() {}
      @Mutation()
      @UseGuards(guard('yes'))
      first() {}
      @Subscription()
      ticks() {}
      @ResolveField()
      id() {}
    }
    const text = `type Row { id: Int } type Query { a: Row, b: String } type Mutation { first: String }
      type Subscription { ticks: String }`
    await expect(boot([Some], text, {}, required)).rejects.toThrow(
      /neither a guard nor @Public\(\):\n {2}Query\.a\n {2}Subscription\.ticks\n/,
    )
    await boot([Some], text, { fieldGuards: [guard('field')] }, required)
  })

  test('a class without @Resolver() is covered by fieldGuards, and by `public: true` alone', async () => {
    @Injectable()
    class ByName {
      a = () => 'a'
    }
    @Resolver()
    class Decorated {
      @Query()
      @Public()
      b() {}
    }
    const fieldGuards = [guard('field', false)]
    const app = await boot([ByName, Decorated], AB, { fieldGuards }, required)
    expect((await ask(app, '{ a }')).body.errors).toMatchObject([{ extensions: { code: 'FORBIDDEN' } }])
    await expect(boot([ByName, Decorated], AB, {}, required)).rejects.toThrow(
      /:\n {2}Query\.a\nThe class of Query\.a has no @Resolver\(\).*`fieldGuards`[^\n]*$/,
    )
    await boot([ByName], 'type Query { a: String }', {}, required)
  })
})

test('requireGuards says what to do about each kind of field', async () => {
  const schema = new GraphQLSchema({
    query: new GraphQLObjectType({
      name: 'Query',
      fields: { own: { type: GraphQLString, resolve: () => 'own' }, a: { type: GraphQLString } },
    }),
  })
  @Resolver()
  class Some {
    @Query()
    a() {}
  }
  await expect(boot([Some], AB, { schema }, { requireGuards: true })).rejects.toThrow(
    /Add `@UseGuards\(\)` or `@Public\(\)` to Query\.a, or .*\nThe schema itself resolves Query\.own, .*move it/,
  )
})

test('two endpoints under a prefix, each with its own path for a guard', async () => {
  const paths: string[] = []
  const looks: GuardFunction = ({ route }) => {
    paths.push(route.path)
    return true
  }
  @Resolver()
  class Some {
    @Query()
    @UseGuards(looks)
    a() {
      return 'a'
    }
  }
  const text = 'type Query { a: String }'
  const second = graphql({ path: 'v2/graphql', schema: buildSchema(text), resolvers: [Some], public: true })
  const app = await boot([Some], text, {}, { prefix: 'api', plugins: [second] })
  for (const path of ['/api/graphql', '/api/v2/graphql']) {
    const response = await app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"query":"{ a }"}',
    })
    expect(await response.json()).toEqual({ data: { a: 'a' } })
  }
  expect(paths).toEqual(['/api/graphql', '/api/v2/graphql'])
  expect(graphqlFields(app).map(({ endpoint }) => endpoint)).toEqual(['graphql', 'v2/graphql'])
})

test.each([
  ['/', 'api', '/api'],
  ['', 'api/v1', '/api/v1'],
  ['/', undefined, '/'],
  ['', undefined, '/'],
])('an endpoint with the path %j and the prefix %j is at %s for a guard', async (path, prefix, at) => {
  const paths: string[] = []
  @Resolver()
  class Some {
    @Query()
    @UseGuards(({ route }: ExecutionContext) => paths.push(route.path) > 0)
    a() {
      return 'a'
    }
  }
  const mount = [{ path: 'x', router: new Hono(), public: true }]
  const app = await boot([Some], 'type Query { a: String }', { path }, { prefix, mount })
  const response = await app.request(at, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"query":"{ a }"}',
  })
  expect(await response.json()).toEqual({ data: { a: 'a' } })
  expect(paths).toEqual([at])
})

test('a subclass without a decorator of its own has the fields and the guards of its base', async () => {
  @Resolver()
  @UseGuards(guard('class'))
  class Base {
    @Query()
    @UseGuards(guard('method', false))
    a() {
      return 'base'
    }
    @Query()
    b() {
      return 'base'
    }
  }
  class Sub extends Base {
    override a() {
      return 'sub'
    }
    override b() {
      return 'sub'
    }
  }
  const app = await boot([Sub], AB)
  const { body } = await ask(app, '{ a b }')
  expect(body.data).toEqual({ a: null, b: 'sub' })
  expect(body.errors).toMatchObject([{ path: ['a'], extensions: { code: 'FORBIDDEN' } }])
  expect(ran.toSorted()).toEqual(['class', 'class', 'method'])
  expect(graphqlFields(app).map(({ resolver }) => resolver)).toEqual([Sub, Sub])
})

describe('what is refused at boot', () => {
  const text = 'type Row { id: Int } type Query { a: Row }'
  const root = (decorate: (value: any, context: any) => void) => {
    @Resolver('Row')
    class Some {
      @Query()
      @decorate
      a() {}
    }
    return Some
  }

  test.each([
    [Use(async (_c, next) => next()), '@Use()', '`middleware` of the app'],
    [RateLimit(false), '@RateLimit()', 'bound a query with `cost`'],
    [Idempotent(), '@Idempotent()', 'a whole HTTP answer'],
    [BodyLimit(10), '@BodyLimit()', 'the option `bodyLimit`'],
  ] as const)('a decorator about a whole request: %#', async (decorator, written, why) => {
    const booting = boot([root(decorator)], text, { fieldGuards: [guard('field')] })
    await expect(booting).rejects.toThrow(`hinojs/graphql: Some.a has ${written}`)
    await expect(booting).rejects.toThrow(why)
  })

  test('the same on the class', async () => {
    @Resolver()
    @BodyLimit(10)
    class Whole {
      @Query()
      a() {}
    }
    await expect(boot([Whole], text)).rejects.toThrow('hinojs/graphql: Whole has @BodyLimit()')
  })

  test('the signature of a webhook', async () => {
    const signature = webhookSignature({ secret: `whsec_${btoa('0123456789abcdef0123456789abcdef')}` })
    await expect(boot([root(UseGuards(signature))], text)).rejects.toThrow('Some.a has a webhookSignature()')
    await expect(boot([root(() => {})], text, { fieldGuards: [signature] })).rejects.toThrow(
      '`fieldGuards` has a webhookSignature()',
    )
  })

  test('@Roles() that no guard of the field reads', async () => {
    @Resolver('Row')
    class Some {
      @Query()
      a() {}
      @ResolveField()
      @Roles('admin')
      id() {}
    }
    const roles = root(Roles('admin'))
    await expect(boot([roles], text)).rejects.toThrow(
      /Some\.a has @Roles\(\).*Add RolesGuard to `fieldGuards`/,
    )
    await expect(boot([roles], text, { fieldGuards: [SignedIn] })).rejects.toThrow('has @Roles()')
    // Those of the endpoint do not count, and `fieldGuards` are not for a field of a row.
    await expect(boot([roles], text, { public: false, guards: [guard('own')] })).rejects.toThrow(
      'has @Roles()',
    )
    await expect(boot([Some], text, { fieldGuards: [guard('own')] })).rejects.toThrow(
      /Some\.id has @Roles\(\).*Add RolesGuard to `@UseGuards\(\)`/,
    )
    await boot([roles], text, { fieldGuards: [guard('own')] })
  })

  test('fieldGuards and a field with a resolver in the schema', async () => {
    const schema = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Root',
        fields: { own: { type: GraphQLString, resolve: () => 'own' } },
      }),
    })
    await expect(boot([], AB, { schema, fieldGuards: [guard('field')] })).rejects.toThrow(
      /Root\.own has a resolver of its own in the schema, which `fieldGuards` cannot guard/,
    )
  })
})

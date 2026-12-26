import type { Context } from 'hono'
import { expect, test } from 'vitest'
import {
  Auth,
  auth,
  callerKey,
  definePermissions,
  RolesGuard,
  SignedIn,
  signedInAs,
} from '../../src/auth/index.js'
import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Public,
  ROLES_KEY,
  Roles,
  UseGuards,
} from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

interface User {
  name: string
  roles: string[]
}
const Caller = callerKey<User>()

@Injectable()
class Users {
  asked = 0

  byToken(token: string | undefined): User | null {
    this.asked++
    if (token === 'ada') return { name: 'ada', roles: ['admin'] }
    if (token === 'bob') return { name: 'bob', roles: ['member'] }
    return null
  }
}

// The function runs at boot in an injection context, so it injects a service.
const byToken = (options: { roles?: boolean } = {}) =>
  auth<User>({
    authenticator: () => {
      const users = inject(Users)
      return { challenge: 'Token', authenticate: (c) => users.byToken(c.req.header('x-token')) }
    },
    ...(options.roles === false ? {} : { roles: (user) => user.roles }),
  })

@Controller()
class Routes {
  private auth = inject(Auth)

  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c)
  }

  @Public()
  @Get('open')
  async open(_input: Input, c: Context) {
    return { name: (await this.auth.find(c, Caller))?.name ?? null }
  }

  @Public()
  @Get('quiet')
  quiet() {
    return { ok: true }
  }

  @Roles('admin')
  @Get('reports')
  reports() {
    return { ok: true }
  }
}

@Controller('staff')
@Roles('admin', 'support')
class Staff {
  @Get()
  list() {
    return { ok: true }
  }

  @Roles('member') // a route value replaces the controller value
  @Get('lounge')
  lounge() {
    return { ok: true }
  }

  @Public()
  @Get('door')
  door() {
    return { ok: true }
  }
}

@Controller()
class Me {
  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c)
  }
}

const as = (token: string) => ({ headers: { 'x-token': token } })
const build = (options: object = {}) =>
  createTestApp({
    controllers: [Routes, Staff],
    plugins: [byToken()],
    guards: [SignedIn, RolesGuard],
    requireGuards: true,
    ...options,
  })

test('SignedIn passes a request with a caller, and the handler reads it with a type', async () => {
  const app = await build()

  const me = await app.request('/me', as('ada'))
  expect(me.status).toBe(200)
  expect(await me.json()).toEqual({ name: 'ada', roles: ['admin'] })

  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toBe('Token')
  expect(await none.json()).toMatchObject({ title: 'Unauthorized', detail: 'Sign in first' })

  expect((await app.request('/me', as('forged'))).status).toBe(401)
})

test('a public route never asks the authenticator, unless its handler asks', async () => {
  const app = await build()
  const users = app.get(Users)

  expect((await app.request('/quiet', as('ada'))).status).toBe(200)
  expect((await app.request('/nowhere', as('ada'))).status).toBe(404)
  expect(users.asked).toBe(0)

  expect(await (await app.request('/open', as('ada'))).json()).toEqual({ name: 'ada' })
  expect(await (await app.request('/open')).json()).toEqual({ name: null })
  // Bad credentials on a public route are an anonymous request, not an error.
  expect(await (await app.request('/open', as('forged'))).json()).toEqual({ name: null })
  expect(users.asked).toBe(3)
})

test('the authenticator is asked once for a request, however many guards ask', async () => {
  const app = await build()

  expect((await app.request('/reports', as('ada'))).status).toBe(200)
  expect(app.get(Users).asked).toBe(1)
})

test('RolesGuard checks @Roles() of a route and of a controller', async () => {
  const app = await build()

  expect((await app.request('/reports')).status).toBe(401)
  expect((await app.request('/reports', as('bob'))).status).toBe(403)
  expect((await app.request('/reports', as('ada'))).status).toBe(200)

  expect((await app.request('/staff', as('bob'))).status).toBe(403)
  expect((await app.request('/staff', as('ada'))).status).toBe(200)
  expect((await app.request('/staff/lounge', as('bob'))).status).toBe(200)
  expect((await app.request('/staff/lounge', as('ada'))).status).toBe(403)
  // @Public() wins over the controller's @Roles().
  expect((await app.request('/staff/door')).status).toBe(200)
  // A route without @Roles() needs a caller and no role.
  expect((await app.request('/me', as('bob'))).status).toBe(200)
})

test('RolesGuard alone answers 401 without a caller', async () => {
  const app = await build({ guards: [RolesGuard] })

  const none = await app.request('/reports')
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toBe('Token')
  expect((await app.request('/reports', as('ada'))).status).toBe(200)
})

test('RolesGuard without the `roles` option stops the boot', async () => {
  await expect(build({ plugins: [byToken({ roles: false })] })).rejects.toThrow(
    /RolesGuard is used, but nothing says which roles a caller has/,
  )
})

test('@Roles() on a route that RolesGuard does not guard stops the boot', async () => {
  const boot = build({ guards: [SignedIn] })
  await expect(boot).rejects.toThrow(/these routes have @Roles\(\), but RolesGuard does not guard them/)
  await expect(boot).rejects.toThrow(/GET \/reports \(Routes\.reports\)/)
  await expect(boot).rejects.toThrow(/GET \/staff \(Staff\.list\)/)
  // A public route is not in the list: nobody is asked for a role there.
  await expect(boot).rejects.not.toThrow(/Staff\.door/)
})

test('@UseGuards(RolesGuard) on the controller is enough for its routes', async () => {
  @Controller('desk')
  @UseGuards(RolesGuard)
  @Roles('admin')
  class Desk {
    @Get()
    list() {
      return { ok: true }
    }
  }
  const app = await build({ controllers: [Desk], guards: [SignedIn] })

  expect((await app.request('/desk', as('bob'))).status).toBe(403)
  expect((await app.request('/desk', as('ada'))).status).toBe(200)
})

test('an application with a roles guard of its own leaves `roles` out, and nothing is checked', async () => {
  class OwnRoles implements CanActivate {
    canActivate(context: ExecutionContext) {
      const needed = context.getMetadata<string[]>(ROLES_KEY)
      return !needed || needed.some((role) => Caller.get(context.c).roles.includes(role))
    }
  }
  const app = await build({ plugins: [byToken({ roles: false })], guards: [SignedIn, OwnRoles] })

  expect((await app.request('/reports', as('bob'))).status).toBe(403)
  expect((await app.request('/reports', as('ada'))).status).toBe(200)
})

test('two plugins that bring an authenticator stop the boot', async () => {
  await expect(build({ plugins: [byToken(), byToken()] })).rejects.toThrow(/Authenticator/)
})

test('a guard without an authenticator stops the boot and says what to add', async () => {
  await expect(build({ plugins: [] })).rejects.toThrow(
    /there is no authenticator.*auth\(\{ authenticator \}\)/,
  )
})

test('the function that returns the authenticator may be async, and `undefined` is nobody', async () => {
  const app = await build({
    plugins: [
      auth<User>({
        authenticator: async () => ({
          authenticate: (c) => (c.req.header('x-token') === 'ada' ? { name: 'ada', roles: [] } : undefined),
        }),
      }),
    ],
    controllers: [Me],
    guards: [SignedIn],
  })

  expect((await app.request('/me', as('ada'))).status).toBe(200)
  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(none.headers.get('www-authenticate')).toBeNull() // no challenge was given
})

test('two caller keys read the same value', async () => {
  const Other = callerKey<{ name: string }>()

  @Controller()
  class Both {
    @Get('both')
    both(_input: Input, c: Context) {
      return { same: Other.get(c) === (Caller.get(c) as unknown), name: Other.get(c).name }
    }
  }
  const app = await build({ controllers: [Both] })

  expect(await (await app.request('/both', as('bob'))).json()).toEqual({ same: true, name: 'bob' })
})

test('signedInAs puts a caller in the place of the authenticator, and the roles rule stays', async () => {
  const eve = { name: 'eve', roles: ['member'] }
  const app = await build({ overrides: [signedInAs(eve)] })

  expect(await (await app.request('/me')).json()).toEqual(eve)
  expect((await app.request('/reports')).status).toBe(403)
  expect(app.get(Users).asked).toBe(0)

  const admin = await build({ overrides: [signedInAs({ name: 'root', roles: ['admin'] })] })
  expect((await admin.request('/reports')).status).toBe(200)
})

test('signedInAs(null) is nobody, and a function chooses the caller for each request', async () => {
  const nobody = await build({ overrides: [signedInAs(null)] })
  expect((await nobody.request('/me')).status).toBe(401)

  const app = await build({
    overrides: [
      signedInAs((c) => {
        const name = c.req.header('x-test-user')
        return name ? { name, roles: name === 'root' ? ['admin'] : [] } : null
      }),
    ],
  })
  const user = (name: string) => ({ headers: { 'x-test-user': name } })

  expect((await app.request('/me')).status).toBe(401)
  expect(await (await app.request('/me', user('eve'))).json()).toMatchObject({ name: 'eve' })
  expect((await app.request('/reports', user('eve'))).status).toBe(403)
  expect((await app.request('/reports', user('root'))).status).toBe(200)
})

test('signedInAs works in an application that has no auth plugin', async () => {
  const app = await build({
    plugins: [],
    controllers: [Me],
    guards: [SignedIn],
    overrides: [signedInAs({ name: 'eve', roles: [] })],
  })
  expect(await (await app.request('/me')).json()).toMatchObject({ name: 'eve' })
})

test('@Roles() that no guard reads stops the boot, also without the auth plugin', async () => {
  @Controller('x')
  class Unread {
    @Roles('admin')
    @Get()
    x() {
      return { ok: true }
    }
  }
  const { Permission, decide } = definePermissions<{ x: { actions: 'see' } }>()
  @Controller('y')
  class WithPermission {
    @Roles('admin')
    @Permission('x', 'see')
    @Get()
    y() {}
  }
  const start = (options: object) => createTestApp({ controllers: [Unread], ...options })
  const message =
    /these routes have @Roles\(\), but RolesGuard does not guard them[\s\S]*GET \/x \(Unread\.x\)/
  await expect(start({})).rejects.toThrow(message)
  await expect(start({})).rejects.toThrow(
    /In a test, give createTestApp the app's `guards` too.*createDecorator<string\[\]>\(\)/,
  )
  await expect(start({ guards: [SignedIn], overrides: [signedInAs({})] })).rejects.toThrow(message)
  const plugins = [
    auth({
      authenticator: () => ({ authenticate: () => ({}) }),
      permissions: () => () => decide(() => true),
    }),
  ]
  await expect(start({ plugins, controllers: [WithPermission] })).rejects.toThrow(/GET \/y/)

  // A guard of the application's own may be the one, in each of its forms; and a public route has none.
  const refuse = () => false
  class Own implements CanActivate {
    canActivate() {
      return false
    }
  }
  for (const guard of [refuse, Own, new Own()]) {
    const app = await start({ guards: [guard] })
    expect((await app.request('/x')).status).toBe(403)
  }
  @Roles('admin')
  @Controller('open')
  class Open {
    @Public()
    @Get()
    open() {
      return { ok: true }
    }
  }
  expect((await (await start({ controllers: [Open] })).request('/open')).status).toBe(200)
})

test('a variable of a middleware is nobody: a public route finds only who the authenticator found', async () => {
  @Controller('door')
  class Door {
    private auth = inject(Auth)

    @Public()
    @Get()
    async door(_input: Input, c: Context) {
      return { found: (await this.auth.find(c, Caller))?.name ?? null, there: Caller.find(c)?.name ?? null }
    }

    /** A guard may put more into the caller than the authenticator knows. */
    @Public()
    @Get('more')
    async more(_input: Input, c: Context) {
      if (await this.auth.find(c, Caller)) Caller.set(c, { name: 'ada of accounts', roles: [] })
      return { found: (await this.auth.find(c, Caller))?.name ?? null }
    }
  }
  const app = await build({
    controllers: [Door],
    middleware: [
      async (c: Context, next: () => Promise<void>) => {
        // Who called the support line, say. It is not who is signed in.
        c.set('caller', { name: c.req.header('x-phone'), roles: ['admin'] })
        await next()
      },
    ],
  })
  const ask = async (path: string, headers: Record<string, string>) =>
    (await app.request(path, { headers: { 'x-phone': 'mallory', ...headers } })).json()
  expect(await ask('/door', {})).toEqual({ found: null, there: null })
  expect(await ask('/door', { 'x-token': 'forged' })).toEqual({ found: null, there: null })
  expect(await ask('/door', { 'x-token': 'ada' })).toEqual({ found: 'ada', there: 'ada' })
  expect(await ask('/door/more', { 'x-token': 'ada' })).toEqual({ found: 'ada of accounts' })
})

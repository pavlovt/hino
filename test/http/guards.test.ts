import { describe, expect, test } from 'vitest'
import {
  App,
  type CanActivate,
  CONTEXT,
  Controller,
  createApp,
  createDecorator,
  type ExecutionContext,
  Get,
  Injectable,
  inject,
  Public,
  ROLES_KEY,
  Roles,
  Scope,
  SetMetadata,
  UnauthorizedException,
  UseGuards,
} from '../../src/index.js'

@Injectable()
class Tokens {
  userFor(token: string | undefined) {
    if (token === 'admin-token') return { name: 'root', roles: ['admin'] }
    if (token === 'user-token') return { name: 'ada', roles: ['user'] }
    return undefined
  }
}

@Injectable()
class AuthGuard implements CanActivate {
  private tokens = inject(Tokens)

  canActivate(context: ExecutionContext) {
    const user = this.tokens.userFor(context.c.req.header('authorization'))
    if (!user) throw new UnauthorizedException('Sign in first')
    context.c.set('user', user)
    return true
  }
}

class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const needed = context.getMetadata<string[]>(ROLES_KEY)
    if (!needed) return true
    const user = context.c.get('user') as { roles: string[] }
    return needed.some((role) => user.roles.includes(role))
  }
}

@Controller('admin')
@UseGuards(RolesGuard)
@Roles('admin')
class AdminController {
  @Get()
  dashboard() {
    return { secret: true }
  }

  @Get('profile')
  @Roles('user', 'admin')
  profile() {
    return { profile: true }
  }

  @Public()
  @Get('login')
  login() {
    return { login: true }
  }
}

describe('guards', () => {
  test('global, controller and route guards run in order; metadata decides', async () => {
    const app = await createApp({ controllers: [AdminController], guards: [AuthGuard], logger: false })
    const as = (token?: string) => (token ? { headers: { authorization: token } } : undefined)

    const anonymous = await app.request('/admin')
    expect(anonymous.status).toBe(401)
    expect(await anonymous.json()).toMatchObject({ title: 'Unauthorized', detail: 'Sign in first' })

    expect((await app.request('/admin', as('user-token'))).status).toBe(403)
    expect((await app.request('/admin', as('admin-token'))).status).toBe(200)
    // The route's @Roles replaces the controller's.
    expect((await app.request('/admin/profile', as('user-token'))).status).toBe(200)
  })

  test('@Public() skips every guard', async () => {
    const app = await createApp({ controllers: [AdminController], guards: [AuthGuard], logger: false })
    expect((await app.request('/admin/login')).status).toBe(200)
    const login = app.routes().find((route) => route.path === '/admin/login')!
    expect(login.public).toBe(true)
    expect(login.guards).toEqual([])
  })

  test('function guards, instance guards and custom decorators', async () => {
    const order: string[] = []
    const Plan = createDecorator<'free' | 'pro'>()
    @Controller('plans')
    @UseGuards((context) => {
      order.push(`fn:${context.getClass().name}.${context.getHandler().name}`)
      return true
    })
    @SetMetadata('audit', true)
    class Plans {
      @Get('pro')
      @Plan('pro')
      @UseGuards({
        canActivate(context) {
          order.push(`instance:${context.getMetadata(Plan.KEY)}:${context.getMetadata('audit')}`)
          return context.c.req.query('plan') === context.getMetadata(Plan.KEY)
        },
      })
      pro() {
        return {}
      }
    }
    const app = await createApp({ controllers: [Plans], logger: false })
    expect((await app.request('/plans/pro?plan=free')).status).toBe(403)
    expect((await app.request('/plans/pro?plan=pro')).status).toBe(200)
    expect(order.slice(0, 2)).toEqual(['fn:Plans.pro', 'instance:pro:true'])
  })

  test('requireGuards refuses to boot with an undeclared route', async () => {
    @Controller('open')
    class Open {
      @Get('declared')
      @Public()
      declared() {}

      @Get('forgotten')
      forgotten() {}
    }
    await expect(createApp({ controllers: [Open], requireGuards: true, logger: false })).rejects.toThrow(
      /neither a guard nor @Public\(\):\n {2}GET \/open\/forgotten \(Open\.forgotten\)/,
    )
    await expect(
      createApp({ controllers: [Open], requireGuards: true, guards: [() => true], logger: false }),
    ).resolves.toBeDefined()
  })

  test('request-scoped providers and controllers', async () => {
    let created = 0
    @Injectable({ scope: Scope.REQUEST })
    class CurrentUser {
      name = inject(CONTEXT).req.header('x-user') ?? 'nobody'
      constructor() {
        created++
      }
    }
    @Controller('scoped', { scope: Scope.REQUEST })
    class ScopedController {
      private user = inject(CurrentUser)

      @Get()
      @UseGuards((context) => context.get(CurrentUser).name !== 'blocked')
      who() {
        return { name: this.user.name }
      }
    }
    @Controller('singleton')
    class SingletonController {
      private app = inject(App)

      @Get()
      who(_input: unknown, c: import('hono').Context) {
        return { name: this.app.resolve(CurrentUser, c).name }
      }
    }
    const app = await createApp({ controllers: [ScopedController, SingletonController], logger: false })
    expect(await (await app.request('/scoped', { headers: { 'x-user': 'ada' } })).json()).toEqual({
      name: 'ada',
    })
    expect(created).toBe(1) // the guard and the controller share one instance per request
    expect((await app.request('/scoped', { headers: { 'x-user': 'blocked' } })).status).toBe(403)
    expect(await (await app.request('/singleton', { headers: { 'x-user': 'bob' } })).json()).toEqual({
      name: 'bob',
    })
  })
})

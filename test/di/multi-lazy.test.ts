// Lists of providers (`multi: true`, `injectAll`) and lazy injection (`inject.lazy`).
import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import {
  Container,
  Controller,
  createApp,
  createToken,
  Get,
  type HealthIndicator,
  Injectable,
  inject,
  injectAll,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type RequestScope,
  Scope,
} from '../../src/index.js'

const requestScope = (): RequestScope => ({
  context: { id: Math.random() } as unknown as Context,
  instances: new Map(),
})

interface Check {
  name: string
  run(): boolean
}
const Checks = createToken<Check>('Checks')

describe('multi-providers', () => {
  test('injectAll() returns every provider of the token, in registration order', () => {
    @Injectable()
    class Disk implements Check {
      name = 'disk'
      run = () => true
    }
    @Injectable()
    class Report {
      checks = injectAll(Checks)
    }
    const container = new Container()
      .register({ provide: Checks, useValue: { name: 'memory', run: () => true }, multi: true })
      .register({ provide: Checks, useClass: Disk, multi: true })
      .register({ provide: Checks, useFactory: () => ({ name: 'queue', run: () => false }), multi: true })
      .register({ provide: Checks, useExisting: Disk, multi: true })

    const { checks } = container.resolve(Report)
    expect(checks.map((check) => check.name)).toEqual(['memory', 'disk', 'queue', 'disk'])
    // The class entry is its own instance; the alias is the Disk singleton.
    expect(checks[3]).toBe(container.resolve(Disk))
    expect(checks[1]).not.toBe(checks[3])
    expect(container.has(Checks)).toBe(true)
    // Singletons: the same list of instances every time.
    expect(container.resolveAll(Checks)[1]).toBe(checks[1])
  })

  test('a token without providers gives an empty list', () => {
    @Injectable()
    class Report {
      checks = injectAll(Checks)
    }
    expect(new Container().resolve(Report).checks).toEqual([])
  })

  test('inject() of a list, injectAll() of a single provider and a mix of the two are errors', () => {
    const list = new Container().register({
      provide: Checks,
      useValue: { name: 'a', run: () => true },
      multi: true,
    })
    expect(() => list.resolve(Checks)).toThrow(
      'hino: Token(Checks) is a list of providers (`multi: true`). Use injectAll(Token(Checks)), which returns an array.',
    )
    expect(() => list.resolve(Checks, { optional: true })).toThrow(/is a list of providers/)
    expect(() => list.register({ provide: Checks, useValue: { name: 'b', run: () => true } })).toThrow(
      /Token\(Checks\) is provided both with and without `multi: true`/,
    )

    const single = new Container().register({ provide: Checks, useValue: { name: 'a', run: () => true } })
    expect(() => single.resolveAll(Checks)).toThrow(
      /has one provider, not a list.*Use inject\(\), or add `multi: true`/,
    )
    expect(() =>
      single.register({ provide: Checks, useValue: { name: 'b', run: () => true }, multi: true }),
    ).toThrow(/provided both with and without/)

    expect(() => injectAll(Checks)).toThrow(/injectAll\(\) was called outside an injection context/)
  })

  test('entries keep their scope', () => {
    let created = 0
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest implements Check {
      name = `request-${++created}`
      run = () => true
    }
    @Injectable({ scope: Scope.REQUEST })
    class Report {
      checks = injectAll(Checks)
    }
    @Injectable()
    class Singleton {
      checks = injectAll(Checks)
    }
    const container = new Container().register({ provide: Checks, useClass: PerRequest, multi: true })

    const first = requestScope()
    expect(container.resolve(Report, undefined, first).checks[0]?.name).toBe('request-1')
    expect(container.resolveAll(Checks, first)[0]?.name).toBe('request-1')
    expect(container.resolve(Report, undefined, requestScope()).checks[0]?.name).toBe('request-2')
    expect(() => container.resolve(Singleton)).toThrow(/singleton Singleton cannot inject request-scoped/)
  })

  test('in an app: entries are created at boot, take part in the lifecycle, and app.getAll() reads them', async () => {
    const events: string[] = []
    @Injectable()
    class Cache implements Check, OnApplicationBootstrap, OnApplicationShutdown, HealthIndicator {
      name = 'cache'
      run = () => true
      onApplicationBootstrap() {
        events.push('cache up')
      }
      onApplicationShutdown() {
        events.push('cache down')
      }
      checkHealth() {
        return true
      }
    }
    @Controller('checks')
    class CheckController {
      private checks = injectAll(Checks)

      @Get()
      list() {
        return this.checks.map((check) => ({ name: check.name, ok: check.run() }))
      }
    }
    const app = await createApp({
      controllers: [CheckController],
      providers: [
        { provide: Checks, useClass: Cache, multi: true },
        { provide: Checks, useFactory: async () => ({ name: 'remote', run: () => false }), multi: true },
      ],
      logger: false,
    })
    expect(events).toEqual(['cache up'])
    expect(await (await app.request('/checks')).json()).toEqual([
      { name: 'cache', ok: true },
      { name: 'remote', ok: false },
    ])
    expect(app.getAll(Checks).map((check) => check.name)).toEqual(['cache', 'remote'])
    expect((await app.health()).checks).toEqual({ Cache: { status: 'up' } })
    await app.close()
    expect(events).toEqual(['cache up', 'cache down'])
  })
})

describe('inject.lazy()', () => {
  test('breaks a cycle: the getter resolves on first call and keeps the result', () => {
    const created: string[] = []
    @Injectable()
    class Orders {
      // Orders and Customers need each other. One side asks lazily.
      private customers = inject.lazy(Customers)
      constructor() {
        created.push('Orders')
      }
      count = () => 3
      ownerOf = (order: number) => this.customers().name(order)
    }
    @Injectable()
    class Customers {
      private orders = inject(Orders)
      constructor() {
        created.push('Customers')
      }
      name = (id: number) => `customer ${id}`
      total = () => this.orders.count()
    }
    const container = new Container()

    const orders = container.resolve(Orders)
    expect(created).toEqual(['Orders']) // Customers does not exist yet
    expect(orders.ownerOf(7)).toBe('customer 7')
    expect(created).toEqual(['Orders', 'Customers'])
    expect(container.resolve(Customers).total()).toBe(3)
    expect(orders.ownerOf(8)).toBe('customer 8')
    expect(created).toEqual(['Orders', 'Customers'])
  })

  test('a missing provider is an error when the class is created, not at the first call', () => {
    class NotDecorated {}
    @Injectable()
    class Needs {
      missing = inject.lazy(NotDecorated)
    }
    expect(() => new Container().resolve(Needs)).toThrow(/no provider for NotDecorated \(needed by Needs\)/)
  })

  test('an ordinary cycle stays an error, and so does a lazy getter called during construction', () => {
    @Injectable()
    class A {
      b = inject(B)
    }
    @Injectable()
    class B {
      a = inject(A)
    }
    expect(() => new Container().resolve(A)).toThrow('hino: circular dependency: A -> B -> A.')

    @Injectable()
    class Eager {
      other = inject.lazy(Other)() // called at once: no better than inject()
    }
    @Injectable()
    class Other {
      eager = inject(Eager)
    }
    expect(() => new Container().resolve(Eager)).toThrow(
      'hino: circular dependency: Eager -> Other -> Eager.',
    )
  })

  test('scopes: a singleton cannot reach a request-scoped provider, a request-scoped class can', () => {
    @Injectable({ scope: Scope.REQUEST })
    class Session {
      id = Math.random()
    }
    @Injectable()
    class Singleton {
      session = inject.lazy(Session)
    }
    @Injectable({ scope: Scope.REQUEST })
    class Handler {
      session = inject.lazy(Session)
    }
    const container = new Container()
    expect(() => container.resolve(Singleton)).toThrow(
      /singleton Singleton cannot inject request-scoped Session/,
    )
    const scope = requestScope()
    const handler = container.resolve(Handler, undefined, scope)
    expect(handler.session()).toBe(container.resolve(Session, undefined, scope))
    expect(() => inject.lazy(Session)).toThrow(/inject\.lazy\(\) was called outside an injection context/)
  })

  test('at boot, an app with a lazy cycle starts and both sides work', async () => {
    @Injectable()
    class Players {
      private teams = inject.lazy(Teams)
      teamOf = (player: string) => this.teams().of(player)
      all = () => ['ada']
    }
    @Injectable()
    class Teams {
      private players = inject(Players)
      of = (player: string) => `team of ${player}`
      size = () => this.players.all().length
    }
    @Controller('teams')
    class TeamController {
      private players = inject(Players)
      private teams = inject(Teams)

      @Get()
      show() {
        return { team: this.players.teamOf('ada'), size: this.teams.size() }
      }
    }
    const app = await createApp({ controllers: [TeamController], logger: false })
    expect(await (await app.request('/teams')).json()).toEqual({ team: 'team of ada', size: 1 })
  })
})

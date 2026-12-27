// A guard on a method that no request comes by does nothing, and must not look as if it did.
import { buildSchema } from 'graphql'
import { expect, test } from 'vitest'
import { definePermissions } from '../../src/auth/index.js'
import { events, OnEvent } from '../../src/events/index.js'
import { graphql, Query, Resolver } from '../../src/graphql/index.js'
import { Idempotent, idempotency } from '../../src/idempotency/index.js'
import {
  BodyLimit,
  type CanActivate,
  type Class,
  Controller,
  createDecorator,
  createToken,
  type ExecutionContext,
  Get,
  Injectable,
  inject,
  Logger,
  Post,
  Public,
  Roles,
  Scope,
  SetMetadata,
  Use,
  UseGuards,
} from '../../src/index.js'
import { Consume } from '../../src/queue/index.js'
import { RateLimit } from '../../src/rate-limit/index.js'
import { Interval, schedule } from '../../src/schedule/index.js'
import { createTestApp } from '../../src/testing/index.js'
import { Socket, sockets } from '../../src/ws/index.js'

class Nobody implements CanActivate {
  canActivate() {
    return false
  }
}
const { Permission } = definePermissions<{ order: { actions: 'delete' } }>()
const passOn = async (_c: unknown, next: () => Promise<void>) => next()

const decorators = [
  [UseGuards(Nobody), '@UseGuards(Nobody)'],
  [Permission('order', 'delete'), "@Permission('order', 'delete')"],
  [Use(passOn), '@Use(passOn)'],
  [Public(), '@Public()'],
  [Roles('admin'), '@Roles()'],
  [BodyLimit(10), '@BodyLimit()'],
  [RateLimit(false), '@RateLimit()'],
] as const

test('on a method of a controller that is no route it stops the boot', async () => {
  for (const [decorator, written] of [...decorators, [Idempotent(), '@Idempotent()'] as const]) {
    @Controller('orders')
    class Orders {
      @Get()
      list() {}
      @decorator
      remove() {}
    }
    const plugins = [idempotency({ caller: () => 'ada' })]
    await expect(createTestApp({ controllers: [Orders], plugins }), written).rejects.toThrow(
      `hino: Orders.remove has ${written}, but it is no route, so it would do nothing`,
    )
  }
})

test('on a service, its class or a method, it stops the boot, however the service comes about', async () => {
  for (const [decorator, written] of decorators) {
    @Injectable()
    class Method {
      @decorator
      remove() {}
    }
    @Injectable()
    @decorator
    class Whole {
      remove() {}
    }
    const refused = (options: object, where: string) =>
      expect(createTestApp(options), `${where} ${written}`).rejects.toThrow(
        `hino: ${where} has ${written}, but ${where.split('.')[0]} is no controller of this app`,
      )
    await refused({ providers: [Method] }, 'Method.remove')
    await refused({ providers: [Whole] }, 'Whole')
  }

  @Injectable()
  class Service {
    @UseGuards(Nobody)
    remove() {}
  }
  @Controller()
  class Injects {
    service = inject(Service)
    @Get()
    get() {}
  }
  @Injectable({ scope: Scope.REQUEST })
  class PerRequest {
    @UseGuards(Nobody)
    remove() {}
  }
  const Token = createToken<Service>('service')
  for (const options of [
    { controllers: [Injects] },
    { providers: [{ provide: Token, useClass: Service }] },
    { providers: [{ provide: Token, useFactory: () => new Service() }] },
    { providers: [{ provide: Token, useValue: new Service() }] },
  ]) {
    await expect(createTestApp(options)).rejects.toThrow(/Service\.remove has @UseGuards\(Nobody\)/)
  }
  await expect(createTestApp({ providers: [PerRequest] })).rejects.toThrow(/PerRequest\.remove has/)

  // A controller that nobody listed, which a service of the same app injects.
  @Controller('forgotten')
  class Forgotten {
    @UseGuards(Nobody)
    @Get()
    get() {}
  }
  @Injectable()
  class Uses {
    forgotten = inject(Forgotten)
  }
  await expect(createTestApp({ providers: [Uses] })).rejects.toThrow(/Forgotten\.get has .*list the class in/)
})

test('what is created after the boot is a warning', async () => {
  @Injectable()
  class Late {
    @UseGuards(Nobody)
    remove() {}
  }
  // Its first request is the first that anything hears of the service.
  @Controller({ scope: Scope.REQUEST })
  class Lazy {
    late = inject(Late)
    @Get()
    get() {
      return { ok: true }
    }
  }
  const warnings: string[] = []
  const logger = { debug() {}, info() {}, warn: (message: string) => warnings.push(message), error() {} }
  const app = await createTestApp({ controllers: [Lazy], logger })
  expect((await app.request('/')).status).toBe(200)
  expect(warnings).toEqual([expect.stringMatching(/^Late\.remove has @UseGuards\(Nobody\)/)])
})

test('what a base class has is for the subclasses to make a route of', async () => {
  abstract class Base {
    @UseGuards(Nobody)
    list(): unknown {
      return {}
    }
    @UseGuards(Nobody)
    remove(): unknown {
      return {}
    }
  }
  @Controller('some')
  class Some extends Base {
    @Get()
    override list() {
      return {}
    }
  }
  const app = await createTestApp({ controllers: [Some] })
  expect((await app.request('/some')).status).toBe(403)

  // The same with a base that is a controller or a service itself.
  @Controller('first')
  class First {
    @UseGuards(Nobody)
    list(): unknown {
      return {}
    }
  }
  @Controller('second')
  class Second extends First {
    @Get()
    override list() {
      return {}
    }
  }
  await createTestApp({ controllers: [First, Second] })
  await expect(createTestApp({ controllers: [First] })).rejects.toThrow(/First\.list has/)

  // A service that a controller extends.
  @Injectable()
  class Service {
    @UseGuards(Nobody)
    list(): unknown {
      return {}
    }
  }
  @Controller('fourth')
  class Fourth extends Service {
    @Get()
    override list() {
      return {}
    }
  }
  await createTestApp({ controllers: [Fourth], providers: [Service] })

  // A route of the base, and a guard added by the subclass.
  abstract class Routed {
    @Get()
    list(): unknown {
      return {}
    }
  }
  @Controller('third')
  class Third extends Routed {
    @UseGuards(Nobody)
    override list() {
      return {}
    }
  }
  expect((await (await createTestApp({ controllers: [Third] })).request('/third')).status).toBe(403)
})

test('methods that others call, and metadata of the application, stay as they are', async () => {
  const Audited = createDecorator<string>()
  @Injectable()
  class Work {
    logger = inject(Logger)
    @OnEvent('order.paid' as never)
    paid() {}
    @Interval(60_000)
    every() {}
    @Consume('mail' as never)
    mail() {}
    @Audited('remove')
    @SetMetadata('own', 1)
    remove() {}
  }
  @Controller()
  class Live {
    @Public()
    @Socket('live')
    live() {}
    @Public()
    @Post()
    post() {}
  }
  const app = await createTestApp({
    controllers: [Live],
    providers: [Work],
    plugins: [events(), schedule(), sockets()],
  })
  await app.close()
})

test('a controller is checked before anything is created', async () => {
  let created = 0
  @Controller()
  class Orders {
    constructor() {
      created++
    }
    @UseGuards(Nobody)
    remove() {}
  }
  await expect(createTestApp({ controllers: [Orders] })).rejects.toThrow(/Orders\.remove has/)
  expect(created).toBe(0)
})

test('on a field of a @Resolver() class it stays, and elsewhere in such a class it stops the boot', async () => {
  const endpoint = (...resolvers: Class[]) =>
    graphql({ schema: buildSchema('type Query { a: String }'), resolvers, public: true })
  @Resolver()
  class Fields {
    @Query()
    @UseGuards(Nobody)
    a() {}
  }
  @Resolver()
  class Helper {
    @Query()
    a() {}
    @UseGuards(Nobody)
    remove() {}
  }
  await createTestApp({ plugins: [endpoint(Fields)] })
  const forAField = /For a GraphQL field: `@Resolver\(\)` on the class.*`resolvers` of graphql\(\)\.$/
  const off = createTestApp({ plugins: [endpoint(Helper)] })
  await expect(off).rejects.toThrow(/^hino: Helper\.remove has @UseGuards\(Nobody\), but it is no route/)
  await expect(off).rejects.toThrow(forAField)
  const unlisted = createTestApp({ providers: [Fields] })
  await expect(unlisted).rejects.toThrow(/^hino: Fields\.a has .*is no controller of this app/)
  await expect(unlisted).rejects.toThrow(forAField)
})

test('a guard of a route is told of no field', async () => {
  let field: unknown = 'not asked'
  @Controller()
  class Some {
    @Get()
    @UseGuards((context: ExecutionContext) => {
      field = context.field
      return true
    })
    get() {}
  }
  await (await createTestApp({ controllers: [Some] })).request('/')
  expect(field).toBeUndefined()
})

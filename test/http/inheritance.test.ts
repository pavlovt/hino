import type { MiddlewareHandler } from 'hono'
import { expect, test } from 'vitest'
import { definePermissions } from '../../src/auth/index.js'
import { needsPlugin } from '../../src/http/decorators.js'
import {
  type App,
  BodyLimit,
  Controller,
  type ExecutionContext,
  Get,
  Header,
  Post,
  Public,
  ROLES_KEY,
  Roles,
  SetMetadata,
  Use,
  UseGuards,
} from '../../src/index.js'
import { createTestApp } from '../../src/testing/index.js'

/** A guard that says that it ran, and refuses a request without its header. */
const guard = (name: string) => {
  const check = ({ c }: ExecutionContext) => {
    c.header('x-ran', name, { append: true })
    return c.req.header(name) === 'yes'
  }
  return Object.defineProperty(check, 'name', { value: name })
}
const [A, B, C] = [guard('a'), guard('b'), guard('c')]
const roles = ({ route, c }: ExecutionContext) => {
  const needed = route.metadata.get(ROLES_KEY) as string[] | undefined
  return !needed || needed.includes(c.req.header('role') ?? '')
}
const start = (controller: new () => object, more: object = {}) =>
  createTestApp({ controllers: [controller], ...more })
const names = (app: App, path: string) =>
  app
    .routes()
    .find((route) => route.path === path)!
    .guards.map((one) => (one as { name: string }).name)
const status = async (app: App, path: string, headers: Record<string, string> = {}) =>
  (await app.request(path, { headers })).status

@UseGuards(A)
abstract class Guarded {
  @Get('base')
  base(): unknown {
    return { ok: true }
  }

  @UseGuards(C)
  @Get('one')
  one(): unknown {
    return { ok: true }
  }
}

test('the guards of a base class stay when the subclass has its own, the base first', async () => {
  @Controller('x')
  @UseGuards(B)
  class Use extends Guarded {
    @Get('own')
    own() {
      return { ok: true }
    }
  }
  const app = await start(Use, { guardUnknownPaths: true })
  for (const path of ['/x/base', '/x/own']) {
    expect(names(app, path)).toEqual(['a', 'b'])
    expect(await status(app, path)).toBe(403)
    expect(await status(app, path, { b: 'yes' })).toBe(403)
    expect(await status(app, path, { a: 'yes' })).toBe(403)
    expect(await status(app, path, { a: 'yes', b: 'yes' })).toBe(200)
  }
  // A path without a route asks the same.
  expect(await status(app, '/x/nowhere', { b: 'yes' })).toBe(403)
  expect(await status(app, '/x/nowhere', { a: 'yes', b: 'yes' })).toBe(404)
})

test('through several classes, and each guard once: one that is listed again stays in its new place', async () => {
  @UseGuards(B)
  abstract class Middle extends Guarded {}
  @Controller('x')
  @UseGuards(C, B)
  class Use extends Middle {}
  expect(names(await start(Use), '/x/base')).toEqual(['a', 'c', 'b'])
  // Both listed: the order is the subclass's.
  @Controller('x')
  @UseGuards(B, C, A)
  class Both extends Middle {}
  expect(names(await start(Both), '/x/base')).toEqual(['b', 'c', 'a'])
})

test('a guard or middleware that would now run after another of the base classes stops the boot', async () => {
  @UseGuards(B)
  abstract class Middle extends Guarded {}
  @Controller('x')
  @UseGuards(A)
  class Turned extends Middle {}
  await expect(start(Turned)).rejects.toThrow(
    /Turned: @UseGuards\(a\) is there again, and would now run after @UseGuards\(b\); in the base class it runs before it/,
  )

  const [first, second] = [async function openFirst() {}, async function openSecond() {}]
  abstract class Base {
    @UseGuards(A, B)
    @Use(first, second)
    @Get('one')
    one(): unknown {
      return {}
    }
  }
  @Controller('x')
  class Method extends Base {
    @UseGuards(A)
    override one() {
      return {}
    }
  }
  await expect(start(Method)).rejects.toThrow(
    /Method\.one: @UseGuards\(a\) is there again.*after @UseGuards\(b\)/,
  )
  @Controller('x')
  class Middleware extends Base {
    @Use(first)
    override one() {
      return {}
    }
  }
  await expect(start(Middleware)).rejects.toThrow(
    /Middleware\.one: @Use\(openFirst\) is there again.*after @Use\(openSecond\)/,
  )
})

test('the headers of a replaced method stay, and for one name the subclass has the word', async () => {
  abstract class Base {
    @Header('cache-control', 'no-store')
    @Header('x-base', 'base')
    @Get()
    list(): unknown {
      return {}
    }
  }
  @Controller('x')
  class Use extends Base {
    @Header('X-Base', 'own')
    @Header('x-own', 'own')
    override list() {
      return {}
    }
  }
  const { headers } = await (await start(Use)).request('/x')
  expect(headers.get('cache-control')).toBe('no-store')
  expect([headers.get('x-base'), headers.get('x-own')]).toEqual(['own', 'own'])
})

test('a method that the base made public, in a subclass with guards of its own, does not start', async () => {
  @UseGuards(A)
  abstract class Base {
    @Public()
    @Get('door')
    door(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  @UseGuards(B)
  class Sub extends Base {}
  await expect(start(Sub)).rejects.toThrow(
    /Sub\.door is @Public\(\) in a base class, so the guard b of the subclass would not run for it/,
  )
  // Also when it is replaced without a word, further down, and for roles.
  @UseGuards(B)
  abstract class Middle extends Base {
    override door() {
      return { ok: true }
    }
  }
  @Controller('x')
  class Far extends Middle {}
  await expect(start(Far)).rejects.toThrow(/Far\.door is @Public\(\) in a base class/)
  @Controller('x')
  @Roles('admin')
  class WithRoles extends Base {}
  await expect(start(WithRoles, { guards: [roles] })).rejects.toThrow(
    /so @Roles\(\) of the subclass would not run/,
  )

  // Said again it is open, with a guard of its own it is closed.
  @Controller('x')
  @UseGuards(B)
  class Said extends Base {
    @Public()
    override door() {
      return super.door()
    }
  }
  expect(await status(await start(Said), '/x/door')).toBe(200)
  @Controller('x')
  @UseGuards(B)
  class Closed extends Base {
    @UseGuards(C)
    override door() {
      return super.door()
    }
  }
  expect(await status(await start(Closed), '/x/door')).toBe(403)
  // Nothing new in the subclass: the base meant the door to be open in front of the same guard.
  for (const again of [UseGuards(A), SetMetadata('other', 1)]) {
    @Controller('x')
    @again
    class Same extends Base {}
    expect(await status(await start(Same), '/x/door')).toBe(200)
  }
})

test('a method that the subclass replaces keeps the guards and the metadata of the base method', async () => {
  abstract class Base {
    @Roles('admin')
    @UseGuards(C)
    @Get('one')
    one(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  class Use extends Base {
    @UseGuards(B)
    @SetMetadata('other', 1)
    override one() {
      return { ok: 'own' }
    }
  }
  const app = await start(Use, { guards: [roles] })
  expect(names(app, '/x/one').slice(1)).toEqual(['c', 'b'])
  expect(await status(app, '/x/one', { b: 'yes', c: 'yes' })).toBe(403)
  expect(await status(app, '/x/one', { b: 'yes', role: 'admin' })).toBe(403)
  expect(await status(app, '/x/one', { b: 'yes', c: 'yes', role: 'admin' })).toBe(200)
})

test("a base's @Roles() stays when the subclass has other metadata, and its own take their place", async () => {
  @Roles('admin')
  abstract class Base {
    @Get()
    list() {
      return { ok: true }
    }
  }
  @Controller('x')
  @SetMetadata('other', 1)
  class Use extends Base {}
  @Controller('x')
  @Roles('member')
  class Members extends Base {}
  const app = await start(Use, { guards: [roles] })
  expect(await status(app, '/x', { role: 'member' })).toBe(403)
  expect(await status(app, '/x', { role: 'admin' })).toBe(200)
  const members = await start(Members, { guards: [roles] })
  expect(await status(members, '/x', { role: 'member' })).toBe(200)
})

test('@Public() of a base class does not open a subclass, which says so itself', async () => {
  @Public()
  abstract class Open {
    @Get('list')
    list(): unknown {
      return { ok: true }
    }
    @Public()
    @Get('door')
    door(): unknown {
      return { ok: true }
    }
    @Public()
    @Get('hall')
    hall(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  class Closed extends Open {
    // Replaced without a decorator, it is as open as it was.
    override door() {
      return { ok: 'own' }
    }
    @Roles('admin')
    override hall() {
      return { ok: 'own' }
    }
  }
  @Public()
  @Controller('x')
  class StillOpen extends Open {}
  const app = await start(Closed, { guards: [A, roles] })
  expect(await status(app, '/x/list')).toBe(403)
  expect(await status(app, '/x/list', { a: 'yes' })).toBe(200)
  expect(await status(app, '/x/door')).toBe(200)
  expect(await status(app, '/x/hall', { a: 'yes' })).toBe(403)
  expect(await status(await start(StillOpen, { guards: [A] }), '/x/list')).toBe(200)
})

test('a subclass that is public over a guarded base does not start', async () => {
  @Public()
  @Controller('x')
  class WholeClass extends Guarded {}
  await expect(start(WholeClass)).rejects.toThrow(/@Public\(\) takes off the guard a/)

  @Controller('x')
  class OneMethod extends Guarded {
    @Public()
    override one() {
      return { ok: true }
    }
  }
  await expect(start(OneMethod)).rejects.toThrow(/OneMethod\.one: @Public\(\) takes off the guard c/)

  // A method without a guard of its own is opened, as in the class that has the guard.
  @Controller('x')
  class Opened extends Guarded {
    @Public()
    override base() {
      return { ok: true }
    }
  }
  expect(await status(await start(Opened), '/x/base')).toBe(200)
})

test('the middleware of a base class stays too, and a body limit is the nearest', async () => {
  const ran: string[] = []
  const mark =
    (name: string): MiddlewareHandler =>
    async (_c, next) => {
      ran.push(name)
      await next()
    }
  const shared = mark('shared')
  @BodyLimit(5)
  @Use(mark('base'), shared)
  abstract class Base {
    @Use(mark('base method'))
    @Post()
    post(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  @Use(mark('own'), shared)
  class Use2 extends Base {
    @Use(mark('own method'))
    override post() {
      return { ok: true }
    }
  }
  @Controller('x')
  @BodyLimit(100)
  class Larger extends Base {}
  const post = async (app: App) =>
    (await app.request('/x', { method: 'POST', body: 'more than five', headers: { 'content-length': '14' } }))
      .status
  const app = await start(Use2)
  expect((await app.request('/x', { method: 'POST' })).status).toBe(201)
  expect(ran).toEqual(['base', 'own', 'shared', 'base method', 'own method'])
  expect(await post(app)).toBe(413)
  expect(await post(await start(Larger))).toBe(201)
})

test('the plugin that a decorator of the base class needs is still needed', async () => {
  const Needs =
    (plugin: string) =>
    (_value: unknown, context: ClassDecoratorContext | ClassMethodDecoratorContext): void =>
      needsPlugin(context, plugin, `@Needs() needs ${plugin}`)
  @Needs('first')
  abstract class Base {
    @Needs('second')
    @Get()
    list(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  @Needs('third')
  class Use extends Base {
    @Needs('fourth')
    override list() {
      return { ok: true }
    }
  }
  const all = ['first', 'second', 'third', 'fourth']
  for (const missing of all) {
    const plugins = all.filter((name) => name !== missing).map((name) => ({ name }))
    await expect(start(Use, { plugins })).rejects.toThrow(`@Needs() needs ${missing}`)
  }
  await start(Use, { plugins: all.map((name) => ({ name })) })
})

test('the order error names a permission as it is written', async () => {
  const { Permission } = definePermissions<{ post: { actions: 'read' | 'write' } }>()
  const [read, write] = [Permission('post', 'read'), Permission('post', 'write')]
  @read
  @write
  abstract class Base {
    @Get()
    list() {}
  }
  @Controller('x')
  @read
  class Sub extends Base {}
  await expect(start(Sub)).rejects.toThrow(
    /Sub: @Permission\('post', 'read'\) is there again, and would now run after @Permission\('post', 'write'\)/,
  )
})

test('@Public() over the @Roles() of the same place does not start: the roles would never be asked', async () => {
  @Controller('x')
  class Method {
    @Public()
    @Roles('admin')
    @Get()
    list() {}
  }
  await expect(start(Method, { guards: [roles] })).rejects.toThrow(
    /Method\.list: @Public\(\) takes off @Roles\('admin'\)/,
  )
  @Public()
  @Controller('x')
  class Whole {
    @Roles('admin', 'owner')
    @Get()
    list() {}
  }
  await expect(start(Whole, { guards: [roles] })).rejects.toThrow(/@Roles\('admin', 'owner'\)/)
  @Public()
  @Roles('admin')
  @Controller('x')
  class Both {
    @Get()
    list() {}
  }
  await expect(start(Both, { guards: [roles] })).rejects.toThrow(/Both\.list/)
  abstract class Base {
    @Roles('admin')
    @Get()
    list(): unknown {
      return {}
    }
  }
  @Controller('x')
  class Opened extends Base {
    @Public()
    override list() {
      return {}
    }
  }
  await expect(start(Opened, { guards: [roles] })).rejects.toThrow(
    /Opened\.list: @Public\(\) takes off @Roles\('admin'\) of Base\.list/,
  )
  @Roles('admin')
  abstract class Staff {
    @Get('one')
    one(): unknown {
      return { ok: true }
    }
    @Get('two')
    two() {}
  }
  @Public()
  @Controller('x')
  class Everyone extends Staff {}
  // The roles are the base's to keep: what helps is to open the methods.
  await expect(start(Everyone, { guards: [roles] })).rejects.toThrow(
    /Everyone\.one: @Public\(\) on the class takes off @Roles\('admin'\) of its base class Staff.*`@Public\(\) override one\(…\)/,
  )
  @Controller('x')
  class Single extends Staff {
    @Public()
    override one() {
      return super.one()
    }
  }
  const single = await start(Single, { guards: [roles] })
  expect([await status(single, '/x/one'), await status(single, '/x/two')]).toEqual([200, 403])

  // One method that is open in a controller with roles is what @Public() is for.
  @Roles('admin')
  @Controller('x')
  class Door {
    @Public()
    @Get('door')
    door() {
      return { ok: true }
    }
    @Get('room')
    room() {}
  }
  const app = await start(Door, { guards: [roles] })
  expect([await status(app, '/x/door'), await status(app, '/x/room')]).toEqual([200, 403])
})

test('a method that the subclass makes another route of is not open because the base method was', async () => {
  abstract class Base {
    @Public()
    @Get('ping')
    status(): unknown {
      return { ok: true }
    }
  }
  @Controller('x')
  class Inside extends Base {
    @Get('internal')
    override status() {
      return { secret: true }
    }
  }
  @Controller('x')
  class Open extends Base {
    @Public()
    @Get('internal')
    override status() {
      return { ok: true }
    }
  }
  const app = await start(Inside, { guards: [A] })
  expect(await status(app, '/x/internal')).toBe(403)
  expect(await status(app, '/x/internal', { a: 'yes' })).toBe(200)
  await expect(start(Inside, { requireGuards: true })).rejects.toThrow(/neither a guard nor @Public/)
  expect(await status(await start(Open, { guards: [A] }), '/x/internal')).toBe(200)
})

// What happens when code is written the way Nest wants it. Each case is a "wrong" half on
// docs/for-agents.md: the page promises these errors, and this file keeps the promise.
import { describe, expect, test } from 'vitest'
import { Controller, createApp, Get, Injectable, inject } from '../src/index.js'

@Injectable()
class UserService {
  all() {
    return ['ada']
  }
}

describe('Nest habits fail at boot with a message that says what to write', () => {
  test('constructor injection', async () => {
    @Controller('users')
    class UserController {
      // Under Nest this parameter would be filled in. Hino passes nothing.
      constructor(private readonly users: UserService) {}

      @Get()
      list() {
        return this.users.all()
      }
    }
    await expect(createApp({ controllers: [UserController], logger: false })).rejects.toThrow(
      /the constructor of UserController takes parameters.*private users = inject\(UserService\)/s,
    )
  })

  test('a service without @Injectable()', async () => {
    class PlainService {}

    @Controller('plain')
    class PlainController {
      service = inject(PlainService)
    }
    await expect(createApp({ controllers: [PlainController], logger: false })).rejects.toThrow(
      /no provider for PlainService \(needed by PlainController\)\. Add @Injectable\(\) to the class PlainService/,
    )
  })

  test('inject() inside a handler', async () => {
    @Controller('late')
    class LateController {
      @Get()
      list() {
        return inject(UserService).all()
      }
    }
    const errors: unknown[] = []
    const app = await createApp({
      controllers: [LateController],
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (_message, fields) => void errors.push(fields?.error),
      },
    })
    expect((await app.request('/late')).status).toBe(500)
    expect(String(errors[0])).toMatch(
      /inject\(\) was called outside an injection context.*not work inside a method/s,
    )
  })

  test('a controller that is registered like a provider', async () => {
    @Controller('users')
    class UserController {
      @Get()
      list() {
        return []
      }
    }
    await expect(createApp({ providers: [UserController], logger: false })).rejects.toThrow(
      /UserController has @Controller\(\) but is listed in `providers`\. List it in `controllers`/,
    )
  })

  test('a class in `controllers` without @Controller()', async () => {
    class NotAController {}
    await expect(createApp({ controllers: [NotAController], logger: false })).rejects.toThrow(
      /NotAController is listed in `controllers` but has no @Controller\(\) decorator/,
    )
  })

  test('legacy decorators (experimentalDecorators in tsconfig.json)', () => {
    // A compiler in legacy mode calls a class decorator with the class alone, and a method
    // decorator with the prototype and the name.
    const legacyClass = Controller('users') as unknown as (target: unknown) => void
    const legacyMethod = Get() as unknown as (prototype: object, name: string) => void
    expect(() => legacyClass(class {})).toThrow(/remove `experimentalDecorators` and `emitDecoratorMetadata`/)
    expect(() => legacyMethod({}, 'list')).toThrow(
      /remove `experimentalDecorators` and `emitDecoratorMetadata`/,
    )
  })
})

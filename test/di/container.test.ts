import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import {
  CONTEXT,
  Container,
  createToken,
  Injectable,
  inject,
  type RequestScope,
  Scope,
} from '../../src/index.js'

const requestScope = (): RequestScope => ({
  context: { id: Math.random() } as unknown as Context,
  instances: new Map(),
})

describe('Container', () => {
  test('creates decorated classes on first use and reuses them', () => {
    @Injectable()
    class Db {
      id = Math.random()
    }
    @Injectable()
    class Users {
      db = inject(Db)
    }
    const container = new Container()
    const users = container.resolve(Users)
    expect(users.db).toBeInstanceOf(Db)
    expect(container.resolve(Users)).toBe(users)
    expect(container.resolve(Db)).toBe(users.db)
  })

  test('inject() works in a constructor and through a base class', () => {
    @Injectable()
    class Db {}
    abstract class Base {
      db = inject(Db)
    }
    @Injectable()
    class Users extends Base {
      again: Db
      constructor() {
        super()
        this.again = inject(Db)
      }
    }
    const users = new Container().resolve(Users)
    expect(users.db).toBe(users.again)
  })

  test('value, class, factory and alias providers', () => {
    const URL = createToken<string>('URL')
    abstract class Mailer {
      abstract send(): string
    }
    class SmtpMailer extends Mailer {
      url = inject(URL)
      send() {
        return `smtp:${this.url}`
      }
    }
    const SHOUT = createToken<string>('SHOUT')
    const ALIAS = createToken<Mailer>('ALIAS')
    const container = new Container()
      .register({ provide: URL, useValue: 'localhost' })
      .register({ provide: Mailer, useClass: SmtpMailer })
      .register({ provide: SHOUT, useFactory: () => inject(Mailer).send().toUpperCase() })
      .register({ provide: ALIAS, useExisting: Mailer })
    expect(container.resolve(Mailer).send()).toBe('smtp:localhost')
    expect(container.resolve(SHOUT)).toBe('SMTP:LOCALHOST')
    expect(container.resolve(ALIAS)).toBe(container.resolve(Mailer))
  })

  test('a later registration overrides an earlier one, including decorated classes', () => {
    @Injectable()
    class Db {
      name = 'real'
    }
    @Injectable()
    class Users {
      db = inject(Db)
    }
    const container = new Container().register({ provide: Db, useValue: { name: 'fake' } })
    expect(container.resolve(Users).db.name).toBe('fake')
  })

  test('reports a missing provider with the dependency trail', () => {
    class NotDecorated {}
    @Injectable()
    class Users {
      dep = inject(NotDecorated)
    }
    expect(() => new Container().resolve(Users)).toThrow(/no provider for NotDecorated \(needed by Users\)/)
  })

  test('optional injection returns undefined', () => {
    const MISSING = createToken<string>('MISSING')
    @Injectable()
    class Users {
      dep = inject(MISSING, { optional: true })
    }
    expect(new Container().resolve(Users).dep).toBeUndefined()
  })

  test('detects circular dependencies', () => {
    @Injectable()
    class A {
      b: unknown = inject(B)
    }
    @Injectable()
    class B {
      a: unknown = inject(A)
    }
    expect(() => new Container().resolve(A)).toThrow(/circular dependency: A -> B -> A/)
  })

  test('inject() outside a context throws', () => {
    @Injectable()
    class Db {}
    expect(() => inject(Db)).toThrow(/outside an injection context/)
  })

  test('transient providers are created for every injection', () => {
    @Injectable({ scope: Scope.TRANSIENT })
    class Id {
      value = Math.random()
    }
    const container = new Container()
    expect(container.resolve(Id)).not.toBe(container.resolve(Id))
  })

  test('request-scoped providers live for one request and can read the context', () => {
    @Injectable({ scope: Scope.REQUEST })
    class CurrentUser {
      c = inject(CONTEXT)
    }
    @Injectable({ scope: Scope.REQUEST })
    class Audit {
      user = inject(CurrentUser)
    }
    const container = new Container()
    const one = requestScope()
    const two = requestScope()
    const audit = container.resolve(Audit, undefined, one)
    expect(audit.user).toBe(container.resolve(CurrentUser, undefined, one))
    expect(audit.user.c).toBe(one.context)
    expect(container.resolve(CurrentUser, undefined, two)).not.toBe(audit.user)
    expect(() => container.resolve(CurrentUser)).toThrow(/outside a request/)
  })

  test('a singleton cannot inject a request-scoped provider', () => {
    @Injectable({ scope: Scope.REQUEST })
    class CurrentUser {}
    @Injectable()
    class Users {
      user = inject(CurrentUser)
    }
    expect(() => new Container().resolve(Users, undefined, requestScope())).toThrow(
      /singleton Users cannot inject request-scoped CurrentUser/,
    )
  })

  test('init() creates registered singletons and awaits async factories in order', async () => {
    const DB = createToken<{ url: string }>('DB')
    const order: string[] = []
    @Injectable()
    class Users {
      db = inject(DB)
      constructor() {
        order.push('users')
      }
    }
    const container = new Container()
      .register({
        provide: DB,
        useFactory: async () => {
          await Promise.resolve()
          order.push('db')
          return { url: 'pg://' }
        },
      })
      .register(Users)
    await container.init()
    expect(order).toEqual(['db', 'users'])
    expect(container.resolve(Users).db.url).toBe('pg://')
    expect(container.instances()).toHaveLength(2)
  })

  test('an async factory injected before it finished is an error', async () => {
    const DB = createToken<object>('DB')
    @Injectable()
    class Users {
      db = inject(DB)
    }
    const container = new Container().register(Users).register({ provide: DB, useFactory: async () => ({}) })
    await expect(container.init()).rejects.toThrow(/async factory and was injected before it finished/)
  })
})

import { describe, expect, expectTypeOf, test } from 'vitest'
import {
  createToken,
  Injectable,
  inject,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  Scope,
  SilentLogger,
} from '../src/index.js'
import { createService, startService } from '../src/testing/index.js'

const NOW = createToken<() => Date>('NOW', { factory: () => () => new Date() })
const REGION = createToken<string>('REGION')

@Injectable()
class Mailer {
  send(_to: string): string {
    throw new Error('This would send a real email')
  }
}

@Injectable()
class Audit {
  readonly lines: string[] = []
  private now = inject(NOW)

  note(line: string) {
    this.lines.push(`${this.now().toISOString()} ${line}`)
  }
}

@Injectable()
class InviteService implements OnApplicationBootstrap {
  booted = false
  private mailer = inject(Mailer)
  private audit = inject(Audit)
  private logger = inject(Logger)
  private region = inject(REGION, { optional: true })

  onApplicationBootstrap() {
    this.booted = true
  }

  invite(email: string) {
    this.logger.info('inviting', { email })
    this.audit.note(`invited ${email}`)
    return { result: this.mailer.send(email), region: this.region ?? null, audit: this.audit }
  }
}

test('a service is created with its overrides, and the rest as it is', () => {
  const invites = createService(InviteService, {
    overrides: [
      { provide: Mailer, useValue: { send: (to: string) => `fake to ${to}` } },
      { provide: NOW, useValue: () => new Date('2030-01-01T00:00:00Z') },
    ],
  })
  const { result, region, audit } = invites.invite('ada@example.com')

  expect(invites).toBeInstanceOf(InviteService)
  expect(result).toBe('fake to ada@example.com')
  expect(region).toBeNull()
  // Not overridden: the real class, with the override that it injects itself.
  expect(audit).toBeInstanceOf(Audit)
  expect(audit.lines).toEqual(['2030-01-01T00:00:00.000Z invited ada@example.com'])
  // There is no app, so nothing booted.
  expect(invites.booted).toBe(false)
})

test('without overrides the real providers are used, and each call makes its own', () => {
  const first = createService(InviteService)
  const second = createService(InviteService)
  expect(first).not.toBe(second)
  expect(() => first.invite('bob@example.com')).toThrow('This would send a real email')
})

test('the logger is silent, unless an override provides one', () => {
  @Injectable()
  class Uses {
    logger = inject(Logger)
  }
  expect(createService(Uses).logger).toBeInstanceOf(SilentLogger)

  const lines: string[] = []
  class Recording extends SilentLogger {
    override info(...args: unknown[]) {
      lines.push(String(args[0]))
    }
  }
  const invites = createService(InviteService, {
    overrides: [
      { provide: Logger, useValue: new Recording() },
      { provide: Mailer, useValue: { send: () => 'sent' } },
    ],
  })
  invites.invite('ada@example.com')
  expect(lines).toEqual(['inviting'])
})

test('a token is a service too, and an override may be a class or a factory', () => {
  @Injectable()
  class QuietMailer extends Mailer {
    override send(to: string) {
      return `quiet to ${to}`
    }
  }
  const GREETING = createToken<string>('GREETING', { factory: () => `hello from ${inject(REGION)}` })
  expect(createService(GREETING, { overrides: [{ provide: REGION, useValue: 'eu' }] })).toBe('hello from eu')
  expect(
    createService(InviteService, {
      overrides: [
        { provide: Mailer, useClass: QuietMailer },
        { provide: REGION, useFactory: () => 'us' },
      ],
    }).invite('ada@example.com'),
  ).toMatchObject({ result: 'quiet to ada@example.com', region: 'us' })
})

test('what it cannot make is an error that says why', () => {
  @Injectable()
  class NeedsRegion {
    region = inject(REGION)
  }
  expect(() => createService(NeedsRegion)).toThrow(/REGION/)

  @Injectable({ scope: Scope.REQUEST })
  class PerRequest {}
  expect(() => createService(PerRequest)).toThrow(/outside a request/)

  const Later = createToken<string>('Later')
  expect(() =>
    createService(Later, { overrides: [{ provide: Later, useFactory: async () => 'late' }] }),
  ).toThrow(/async/)
})

test('an error of createService says where the provider goes, and what waits for an async one', () => {
  @Injectable()
  class NeedsRegion {
    region = inject(REGION)
  }
  expect(() => createService(NeedsRegion)).toThrow(
    /no provider for Token\(REGION\) \(needed by NeedsRegion\).* for it to `overrides`/,
  )
  const overrides = [{ provide: REGION, useFactory: async () => 'eu' }]
  expect(() => createService(NeedsRegion, { overrides })).toThrow(/`await startService\(\)`/)
})

describe('startService', () => {
  const log: string[] = []

  @Injectable()
  class Pool implements OnApplicationBootstrap, OnApplicationShutdown {
    region = inject(REGION)
    onApplicationBootstrap() {
      log.push(`pool up in ${this.region}`)
    }
    async onApplicationShutdown() {
      await Promise.resolve()
      log.push('pool down')
    }
  }

  @Injectable()
  class Prices implements OnApplicationBootstrap, OnApplicationShutdown {
    private pool = inject(Pool)
    region = ''
    async onApplicationBootstrap() {
      await Promise.resolve()
      this.region = this.pool.region
      log.push('prices up')
    }
    onApplicationShutdown() {
      log.push('prices down')
    }
  }
  const overrides = [{ provide: REGION, useFactory: async () => 'eu' }]

  test('waits for async factories, calls the hooks in the order of an app, and closes once', async () => {
    log.length = 0
    const started = await startService(Prices, { overrides })
    expectTypeOf(started.service).toEqualTypeOf<Prices>()
    expect(started.service.region).toBe('eu')
    expect(log).toEqual(['pool up in eu', 'prices up'])
    await Promise.all([started.close(), started.close()])
    expect(log.slice(2)).toEqual(['prices down', 'pool down'])
  })

  test('makes what an async factory of the service itself makes', async () => {
    const LATER = createToken<{ rows: number }>('LATER')
    const later = [{ provide: LATER, useFactory: async () => ({ rows: 2 }) }]
    expect((await startService(LATER, { overrides: later })).service).toEqual({ rows: 2 })
  })

  test('names what is missing, and who needs it', async () => {
    await expect(startService(Prices)).rejects.toThrow(
      /no provider for Token\(REGION\) \(needed by Prices -> Pool\).* for it to `overrides`/,
    )
  })

  test('says that an async factory comes too late in the list', async () => {
    const late = [{ provide: Pool, useClass: Pool }, ...overrides]
    await expect(startService(Prices, { overrides: late })).rejects.toThrow(
      /REGION\) has an async factory .*List it in `overrides` before/,
    )
  })

  test('closes what was made when a hook fails, and reports that failure', async () => {
    log.length = 0
    @Injectable()
    class Broken implements OnApplicationBootstrap {
      private pool = inject(Pool)
      onApplicationBootstrap() {
        throw new Error(`no prices in ${this.pool.region}`)
      }
    }
    await expect(startService(Broken, { overrides })).rejects.toThrow('no prices in eu')
    expect(log).toEqual(['pool up in eu', 'pool down'])
  })

  test('calls every shutdown hook, and a failure of one fails the test', async () => {
    log.length = 0
    @Injectable()
    class Stuck implements OnApplicationShutdown {
      pool = inject(Pool)
      onApplicationShutdown() {
        throw new Error('stuck')
      }
    }
    const { close } = await startService(Stuck, { overrides })
    await expect(close()).rejects.toThrow('stuck')
    expect(log).toEqual(['pool up in eu', 'pool down'])
  })

  test('a transient service with hooks is an error, and one without is made', async () => {
    @Injectable({ scope: Scope.TRANSIENT })
    class Each implements OnApplicationBootstrap {
      onApplicationBootstrap() {}
    }
    await expect(startService(Each)).rejects.toThrow(/Each is transient, and has onApplicationBootstrap\(\)/)
    @Injectable({ scope: Scope.TRANSIENT })
    class Plain {}
    expect((await startService(Plain)).service).toBeInstanceOf(Plain)
  })
})

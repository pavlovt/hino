import { expect, test } from 'vitest'
import {
  createToken,
  Injectable,
  inject,
  Logger,
  type OnApplicationBootstrap,
  Scope,
  SilentLogger,
} from '../src/index.js'
import { createService } from '../src/testing/index.js'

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

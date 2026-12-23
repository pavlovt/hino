/**
 * Dependency injection: services, tokens, the four provider shapes and scopes.
 *
 * Guide: docs/dependency-injection.md
 *
 * Not like Nest: no constructor injection (`constructor(private users: UserService)`), no
 * `@Inject(TOKEN)`, and no `@Module` with `providers`, `imports` and `exports`. A class with
 * `@Injectable()` provides itself. A class takes what it needs with `inject()` in a field
 * initialiser. `createApp({ providers })` is only for values, factories and replacements.
 */
import {
  type AppOptions,
  CONTEXT,
  Controller,
  createApp,
  createToken,
  Get,
  Injectable,
  type Input,
  inject,
  Scope,
} from 'hino'
import { z } from 'zod'

// A class is its own token. Nothing registers it: it is created when something injects it.
@Injectable()
export class Clock {
  now = () => new Date()
}

// A token stands for a value that is not a class. This one needs a provider (see `options`).
export const GREETING = createToken<string>('GREETING')

// A token with a factory provides itself. The factory may inject.
export const STARTED_AT = createToken('STARTED_AT', { factory: () => inject(Clock).now() })

// An abstract class is a token too: inject the contract, provide an implementation.
export abstract class Mailer {
  abstract send(to: string, text: string): string
}

@Injectable()
export class SmtpMailer extends Mailer {
  send(to: string, text: string) {
    return `smtp to ${to}: ${text}`
  }
}

export const SIGNATURE = createToken<string>('SIGNATURE')
export const NOTIFIER = createToken<Mailer>('NOTIFIER')

@Injectable()
export class Greeter {
  private greeting = inject(GREETING)
  private signature = inject(SIGNATURE)
  private mailer = inject(Mailer)

  greet(name: string) {
    return this.mailer.send(name, `${this.greeting}, ${name}. ${this.signature}`)
  }
}

// One instance for each request. Only a request-scoped class can inject CONTEXT.
@Injectable({ scope: Scope.REQUEST })
export class RequestInfo {
  private c = inject(CONTEXT)
  readonly language = this.c.req.header('accept-language') ?? 'en'
}

const byName = { params: z.object({ name: z.string().min(1) }) }

// A singleton cannot inject a request-scoped class, so this controller is request-scoped.
// It may inject singletons such as Greeter.
@Controller({ path: 'greetings', scope: Scope.REQUEST })
export class GreetingController {
  private greeter = inject(Greeter)
  private info = inject(RequestInfo)

  @Get(':name', byName)
  greet({ params }: Input<typeof byName>) {
    return { message: this.greeter.greet(params.name), language: this.info.language }
  }
}

export const options = {
  controllers: [GreetingController],
  providers: [
    { provide: GREETING, useValue: 'Hello' },
    { provide: Mailer, useClass: SmtpMailer },
    { provide: SIGNATURE, useFactory: () => `Sent since ${inject(STARTED_AT).getFullYear()}` },
    { provide: NOTIFIER, useExisting: Mailer }, // a second name for the same instance
  ],
} satisfies AppOptions

export const buildApp = () => createApp(options)

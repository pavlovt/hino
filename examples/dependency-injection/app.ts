/**
 * Dependency injection: services, tokens, the four provider shapes, lists of providers,
 * scopes, and two services that need each other.
 *
 * Guide: docs/dependency-injection.md
 *
 * Not like Nest: no constructor injection (`constructor(private users: UserService)`), no
 * `@Inject(TOKEN)`, and no `@Module` with `providers`, `imports` and `exports`. A class with
 * `@Injectable()` provides itself. A class takes what it needs with `inject()` in a field
 * initialiser. `createApp({ providers })` is only for values, factories and replacements.
 * `forwardRef()` is `inject.lazy()`.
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
  injectAll,
  Scope,
} from 'hinojs'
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

// A list: every provider with `multi: true` adds to it, and injectAll() returns them all.
export const CHANNELS = createToken<string>('CHANNELS')

// Greeter injects History, and History needs Greeter. With inject() on both sides that is a
// circular dependency, which stops the boot. One side asks with inject.lazy(): it gets a
// getter, and the other class is looked up when the getter is first called.
@Injectable()
export class History {
  private greeter = inject.lazy(Greeter)
  private names: string[] = []

  add = (name: string) => void this.names.push(name)
  last() {
    const name = this.names.at(-1)
    return name === undefined ? undefined : this.greeter().compose(name)
  }
}

@Injectable()
export class Greeter {
  private greeting = inject(GREETING)
  private signature = inject(SIGNATURE)
  private mailer = inject(Mailer)
  private history = inject(History)
  readonly channels = injectAll(CHANNELS)

  compose = (name: string) => `${this.greeting}, ${name}. ${this.signature}`

  greet(name: string) {
    this.history.add(name)
    return this.mailer.send(name, this.compose(name))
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
    return {
      message: this.greeter.greet(params.name),
      language: this.info.language,
      channels: this.greeter.channels,
    }
  }
}

export const options = {
  controllers: [GreetingController],
  providers: [
    { provide: GREETING, useValue: 'Hello' },
    { provide: Mailer, useClass: SmtpMailer },
    { provide: SIGNATURE, useFactory: () => `Sent since ${inject(STARTED_AT).getFullYear()}` },
    { provide: NOTIFIER, useExisting: Mailer }, // a second name for the same instance
    { provide: CHANNELS, useValue: 'email', multi: true },
    { provide: CHANNELS, useFactory: () => `sms via ${inject(GREETING).toLowerCase()}`, multi: true },
  ],
} satisfies AppOptions

export const buildApp = () => createApp(options)

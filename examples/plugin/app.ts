/**
 * A plugin of your own: a decorator, a plugin that collects the decorated methods, an
 * event the application can listen to, a middleware, an error mapper, a step of some routes that
 * sees their validated input, and a clean stop.
 *
 * Guide: docs/plugins.md
 *
 * Not like Nest: no dynamic module (`forRoot()`), no `DiscoveryService`, no
 * `OnModuleInit`. A plugin is an object with `setup`, `start` and `stop`. It finds the
 * decorated methods by going through `app.instances()`, and the application turns it on
 * with `createApp({ plugins: [audit()] })`.
 */
import {
  type App,
  type AppOptions,
  type Class,
  Controller,
  createApp,
  createMetaKey,
  Get,
  getMemberMeta,
  getMembersWith,
  Injectable,
  type Input,
  inject,
  type MemberContext,
  type Middleware,
  NotFoundException,
  needsPlugin,
  type Plugin,
  Post,
  setMemberMeta,
} from 'hinojs'
import { createEvent, EventBus, events, OnEvent } from 'hinojs/events'
import type { Context, Next } from 'hono'
import { z } from 'zod'

// ---- The plugin. In a package of its own these would be the exports. ----

/** Thrown by `AuditLog.find`. The plugin's error mapper turns it into a 404. */
export class AuditEntryNotFound extends Error {}

/** An event of the plugin, with the plugin's name as a prefix. The application listens to it. */
export const AuditRecorded = createEvent<{ action: string; count: number }>('audit.recorded')

const AUDITED = createMetaKey<string>('audit.action')

/** The plugin's decorator: every call of the method is recorded under `action`. */
export function Audited(action: string) {
  return (_value: (...args: any[]) => unknown, context: ClassMethodDecoratorContext): void => {
    setMemberMeta(context as MemberContext, AUDITED, action)
    // A controller with this decorator, in an app without the plugin, does not start: nothing
    // would be recorded, and nobody would know.
    needsPlugin(context, 'audit', '@Audited() needs audit() in plugins')
  }
}

/** The plugin's service. The application injects it like any other. */
@Injectable()
export class AuditLog {
  // Optional: the plugin works in an app without events(), and then emits nothing.
  private bus = inject(EventBus, { optional: true })
  readonly entries: string[] = []
  /** The methods the plugin found, as `Class.method`. */
  readonly watched: string[] = []
  /** What requests asked the `@Audited` routes to do. */
  readonly inputs: Array<{ action: string; params: unknown; body: unknown }> = []

  record(action: string) {
    this.entries.push(action)
    void this.bus?.emit(AuditRecorded, { action, count: this.entries.length })
  }

  find(index: number) {
    const entry = this.entries[index]
    if (entry === undefined) throw new AuditEntryNotFound(`No audit entry ${index}`)
    return entry
  }
}

/**
 * A middleware the plugin brings: every response says how many entries there are. It runs
 * after the application's own middleware. It is exported, so an application that needs it
 * earlier can list it in its own `middleware`, and then it runs there and only there.
 */
@Injectable()
export class AuditHeader implements Middleware {
  private log = inject(AuditLog)

  async use(c: Context, next: Next) {
    await next()
    c.header('x-audit-count', String(this.log.entries.length))
  }
}

/** A controller the plugin brings. It gets the app's prefix and guards like any other. */
@Controller('audit')
export class AuditController {
  private log = inject(AuditLog)

  @Get()
  list() {
    return { entries: this.log.entries, watched: this.log.watched }
  }

  @Get(':index')
  one(input: { params: { index: string } }) {
    return { entry: this.log.find(Number(input.params.index)) }
  }
}

export function audit(): Plugin {
  const restore: Array<() => void> = []
  return {
    name: 'audit',
    providers: [AuditLog],
    controllers: [AuditController],
    middleware: [AuditHeader],
    mapError: (error) =>
      error instanceof AuditEntryNotFound ? new NotFoundException(error.message) : undefined,
    // Asked once for each route at boot. A route that it returns nothing for is built as if the
    // plugin were not there.
    route(route, app) {
      const action = getMemberMeta(route.controller, route.handlerName, AUDITED)
      if (action === undefined) return undefined
      return {
        // Behind the guards and the validation, right before the handler: `body` is what the
        // handler gets, and it is not read a second time.
        afterValidation(_c, { params, body }) {
          app.get(AuditLog).inputs.push({ action, params, body })
        },
      }
    },
    // Every singleton exists now, and no request has arrived yet.
    setup(app: App) {
      const log = app.get(AuditLog)
      for (const instance of app.instances()) {
        if (typeof instance !== 'object' || instance === null) continue
        const cls = instance.constructor as Class
        for (const [member, action] of getMembersWith(cls, AUDITED)) {
          const target = instance as Record<string | symbol, (...args: unknown[]) => unknown>
          const original = target[member]!
          target[member] = function (this: unknown, ...args: unknown[]) {
            log.record(action)
            return original.apply(this, args)
          }
          restore.push(() => {
            target[member] = original
          })
          log.watched.push(`${cls.name}.${String(member)}`)
        }
      }
    },
    // Runs first when the app closes: undo what setup did, stop timers, close connections.
    stop() {
      for (const undo of restore) undo()
    },
  }
}

// ---- The application. ----

@Injectable()
export class Notifier {
  readonly messages: string[] = []

  @OnEvent(AuditRecorded)
  onRecorded(event: { action: string; count: number }) {
    this.messages.push(`#${event.count} ${event.action}`)
  }
}

const note = { body: z.object({ text: z.string().trim().min(1) }) }

@Controller('accounts')
export class AccountController {
  @Get(':id/close')
  @Audited('account.closed')
  close(input: { params: { id: string } }) {
    return { closed: input.params.id }
  }

  @Post(':id/notes', note)
  @Audited('account.noted')
  addNote({ body }: Input<typeof note>) {
    return { text: body.text }
  }
}

export const options = {
  controllers: [AccountController],
  providers: [Notifier],
  plugins: [events(), audit()],
} satisfies AppOptions

export const buildApp = () => createApp(options)

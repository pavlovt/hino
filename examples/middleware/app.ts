/**
 * Middleware: CORS, security headers, request ids and ETags from Hono, a middleware class that
 * uses a service, and secrets kept out of the log.
 *
 * Guide: docs/middleware.md
 *
 * Not like Nest: no `helmet` or `app.enableCors()`, and no `configure(consumer)` in a
 * module. Hino builds none of these: Hono has the middleware, and `@Use()` or
 * `createApp({ middleware })` attaches it. An interceptor becomes a
 * middleware class with `use(c, next)`.
 */
import {
  type AppOptions,
  BodyLimit,
  ConsoleLogger,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  type Middleware,
  Post,
  Use,
} from 'hinojs'
import type { Context, Next } from 'hono'
import { cors } from 'hono/cors'
import { etag } from 'hono/etag'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'

@Injectable()
export class AuditLog {
  readonly lines: string[] = []
}

// Middleware as a class can inject. Code after `next()` runs once the handler has answered.
@Injectable()
export class Audit implements Middleware {
  private log = inject(AuditLog)
  private logger = inject(Logger)

  async use(c: Context, next: Next) {
    await next()
    this.log.lines.push(`${c.req.method} ${c.req.path} ${c.res.status} ${c.get('requestId')}`)
    // Fields with a name that says secret are written as `[redacted]`, at any depth.
    this.logger.info('upload', { from: c.req.header('x-user-email'), status: c.res.status })
  }
}

// Order: app middleware, then the controller's, then the route's, then guards and the handler.
@Controller('uploads')
@Use(etag()) // every route of this controller
export class UploadController {
  @Get()
  list() {
    return []
  }

  @Post()
  @Use(Audit) // this route only
  @BodyLimit(1024) // not middleware: Hino's own limit, answered with a 413 problem document
  async upload(_input: Input, c: Context) {
    return { bytes: (await c.req.text()).length }
  }
}

export const options = {
  controllers: [UploadController],
  // A list of names of your own takes the place of the default one, so it names secrets too.
  logger: new ConsoleLogger({ redact: /password|secret|token|authorization|cookie|from|email/i }),
  // Every request the app answers, also a 404. CORS belongs here and not on a controller:
  // the browser's preflight is an OPTIONS request, which matches no controller route.
  middleware: [requestId(), secureHeaders(), cors({ origin: 'https://app.example.com' })],
} satisfies AppOptions

export const buildApp = () => createApp(options)

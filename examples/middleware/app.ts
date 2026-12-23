/**
 * Middleware: Hono's own for CORS, security headers, request ids and body limits, and a
 * class of your own where middleware needs a service.
 *
 * Guide: docs/middleware.md
 *
 * Not like Nest: no `@nestjs/throttler`, `helmet` or `app.enableCors()`, and no
 * `configure(consumer)` in a module. Hino builds none of these: Hono has the middleware,
 * and `@Use()` or `createApp({ middleware })` attaches it. An interceptor becomes a
 * middleware class with `use(c, next)`.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type Middleware,
  PayloadTooLargeException,
  Post,
  Use,
} from 'hino'
import type { Context, Next } from 'hono'
import { bodyLimit } from 'hono/body-limit'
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

  async use(c: Context, next: Next) {
    await next()
    this.log.lines.push(`${c.req.method} ${c.req.path} ${c.res.status} ${c.get('requestId')}`)
  }
}

const limit = bodyLimit({
  maxSize: 1024,
  // Hono's own answer is plain text. Throw, and the error is a problem document like the rest.
  onError: () => {
    throw new PayloadTooLargeException('An upload may be 1 KB at most')
  },
})

// Order: app middleware, then the controller's, then the route's, then guards and the handler.
@Controller('uploads')
@Use(etag()) // every route of this controller
export class UploadController {
  @Get()
  list() {
    return []
  }

  @Post()
  @Use(limit, Audit) // this route only, left to right
  async upload(_input: Input, c: Context) {
    return { bytes: (await c.req.text()).length }
  }
}

export const options = {
  controllers: [UploadController],
  // Every request the app answers, also a 404. CORS belongs here and not on a controller:
  // the browser's preflight is an OPTIONS request, which matches no controller route.
  middleware: [requestId(), secureHeaders(), cors({ origin: 'https://app.example.com' })],
} satisfies AppOptions

export const buildApp = () => createApp(options)

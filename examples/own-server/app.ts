/**
 * Beside plain Hono, on your own server: routers that you already have are mounted behind the
 * guards, and `main.ts` starts the server itself with Hino's graceful shutdown.
 *
 * Guides: docs/guards.md (mounted routers) and docs/lifecycle.md (your own server)
 *
 * Not like Nest: no `app.use()` of an Express router that the guards do not see. A router in
 * `mount` is behind the app's guards, unless it says that it is `public`.
 */
import {
  All,
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  type ExecutionContext,
  Get,
  Injectable,
  inject,
  Options,
  Public,
  UnauthorizedException,
} from 'hinojs'
import { Hono } from 'hono'

@Injectable()
export class Visits {
  count = 0
}

export class KeyGuard implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    // A development default would be a key that everyone knows: without the variable, nobody gets in.
    const key = process.env.API_KEY
    if (!key || c.req.header('x-api-key') !== key) throw new UnauthorizedException('Send x-api-key')
    return true
  }
}

// Stands for the router of an old service or of a library. It needs a provider, so it is made
// by a function, which Hino calls at boot.
const reports = () => {
  const visits = inject(Visits)
  return new Hono().get('/visits', (c) => c.json({ visits: visits.count }))
}

@Controller('pages')
export class PageController {
  private visits = inject(Visits)

  @Public()
  @Get()
  read() {
    this.visits.count++
    return { title: 'Hello' }
  }

  // HEAD comes with GET. For OPTIONS, and for any method, there are decorators too.
  @Public()
  @Options()
  allowed() {
    return { methods: ['GET', 'HEAD', 'OPTIONS'] }
  }

  @Public()
  @All('echo')
  echo() {
    return { ok: true }
  }
}

export const options = {
  controllers: [PageController],
  providers: [Visits],
  // For the controllers and the mounted routers: /api/pages, /api/reports/visits.
  prefix: 'api',
  guards: [KeyGuard],
  mount: [
    { path: 'reports', router: reports },
    { path: 'ping', router: new Hono().get('/', (c) => c.text('pong')), public: true },
  ],
  // A path without a route asks the guards first, so a stranger cannot tell which routes exist.
  guardUnknownPaths: true,
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

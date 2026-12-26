// What requests of one isolate share while it still runs, for shared.workers.ts: each may be gone before the
// others, and on workerd nobody may touch what another has opened.
import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  Get,
  type HealthIndicator,
  Injectable,
  type Input,
  inject,
  UseGuards,
} from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { Cache, cache } from 'hinojs/cache'
import { Bindings, createWorker } from 'hinojs/cloudflare'
import { rateLimit } from 'hinojs/rate-limit'

declare global {
  namespace Cloudflare {
    interface Env {
      /** A server that answers each request after a while, and counts them by path. */
      SLOW: string
    }
  }
}

let boots = 0
const slow = async (env: Cloudflare.Env, path: string) => {
  const response = await fetch(`${env.SLOW}${path}`)
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  return response.text()
}

@Injectable()
class SlowCheck implements HealthIndicator {
  private env = inject(Bindings)
  async checkHealth() {
    await slow(this.env, '/health')
  }
}

/** Asks elsewhere, as a guard does that reads a session. `?pass` is let through. */
@Injectable()
class SlowGuard implements CanActivate {
  private env = inject(Bindings)
  async canActivate(context: ExecutionContext) {
    await slow(this.env, context.c.req.query('hangs') === undefined ? '/guard' : '/hangs/guard')
    return context.c.req.query('pass') !== undefined
  }
}

@Controller()
class SharedController {
  private cache = inject(Cache)
  private env = inject(Bindings)

  @Get('boots')
  boots() {
    return { boots }
  }

  @Get('load/:key')
  async load({ params, query }: Input) {
    const load = async () => {
      if (query.by !== 'timer')
        return slow(this.env, `/${query.fail === undefined ? 'load' : 'fail'}/${params.key}`)
      await new Promise((resolve) => setTimeout(resolve, Number(query.ms ?? 400)))
      return 'timer'
    }
    return { value: await this.cache.getOrSet(params.key as string, load, { ttl: 60_000 }) }
  }

  @Get('guarded')
  @UseGuards(SlowGuard)
  guarded() {
    return { ok: true }
  }

  @Get('me')
  @UseGuards(SignedIn)
  me() {
    return { ok: true }
  }
}

export default createWorker(async (env) => {
  boots++
  await slow(env, '/boot')
  return {
    controllers: [SharedController],
    providers: [SlowCheck],
    health: { timeout: 60_000 },
    plugins: [
      cache(),
      rateLimit({
        limit: 1000,
        window: 60_000,
        // Turns are for a limit that does not count by address before the guards.
        key: (c) => c.req.header('x-user'),
        refusals: { limit: 2, window: 60_000, statuses: [403] },
      }),
      jwtAuth({
        jwks: {
          url: `${env.SLOW}/jwks`,
          allowHttp: true,
          algorithms: ['RS256'],
          cacheFor: 500,
          cooldown: 100,
          timeout: 60_000,
        },
      }),
    ],
  }
})

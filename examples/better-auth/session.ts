// The Hino side of better-auth, and all of it: the instance as a provider, the session as a
// typed request value, two guards, and a plugin that serves better-auth's routes.
import { isAPIError } from 'better-auth/api'
import {
  type CanActivate,
  createContextKey,
  createToken,
  type ExecutionContext,
  HttpException,
  Injectable,
  inject,
  type Plugin,
  ROLES_KEY,
  UnauthorizedException,
} from 'hino'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { type Auth, makeAuth } from './auth.js'
import { Env } from './config.js'
import { Database } from './database.js'

/** The better-auth instance: made once, at boot, from the checked configuration and the database. */
export const BetterAuth = createToken<Auth>('BetterAuth', {
  factory: () => {
    const env = inject(Env)
    return makeAuth(inject(Database).db, { secret: env.BETTER_AUTH_SECRET, url: env.BETTER_AUTH_URL })
  },
})

/** `{ user, session }`, with the fields that better-auth's plugins add, such as `user.role`. */
export type SessionOf = Auth['$Infer']['Session']

/** Set by the guard, read by a handler: `Session.get(c).user`. */
export const Session = createContextKey<SessionOf>('session')
const Read = createContextKey<Promise<SessionOf | null>>('session.read')

@Injectable()
export class Sessions {
  private auth = inject(BetterAuth)

  /**
   * The session of this request, or `null`. better-auth is asked once for a request, however
   * many guards ask, and never for a public route that does not call this.
   */
  read(c: Context): Promise<SessionOf | null> {
    let read = Read.find(c)
    if (!read) {
      read = this.ask(c)
      Read.set(c, read)
    }
    return read
  }

  private async ask(c: Context) {
    // The cookie, or a bearer token: better-auth looks at both.
    const { headers, response } = await this.auth.api.getSession({
      headers: c.req.raw.headers,
      returnHeaders: true,
    })
    // better-auth extends a session that is in use, and then it has a cookie to send. Without
    // this line the browser keeps the old one, and the user is signed out too early.
    for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true })
    if (response) Session.set(c, response)
    return response
  }
}

/** Passes a request that has a session. List it in `guards`. */
@Injectable()
export class SignedIn implements CanActivate {
  private sessions = inject(Sessions)

  async canActivate(context: ExecutionContext) {
    if (!(await this.sessions.read(context.c))) throw new UnauthorizedException('Sign in first')
    return true
  }
}

/** Checks `@Roles()` against `user.role`, which better-auth's admin plugin keeps as `admin,support`. */
export class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const needed = context.getMetadata<string[]>(ROLES_KEY)
    if (!needed) return true
    const roles = Session.get(context.c).user.role?.split(',') ?? []
    return needed.some((role) => roles.includes(role)) // false is a 403
  }
}

/**
 * Serves better-auth's own routes (sign-up, sign-in, sign-out and the rest) under its base
 * path, and turns the errors of `auth.api.*` calls into HTTP errors.
 */
export function betterAuthRoutes(options: { maxBody?: number } = {}): Plugin {
  return {
    name: 'better-auth',
    async setup(app) {
      const auth = app.get(BetterAuth)
      // `/api/auth` unless the configuration has `basePath`. The type knows only what was passed.
      const { basePath = '/api/auth' } = (await auth.$context).options as { basePath?: string }
      // Outside the application's guards and route table: better-auth decides who may call
      // these. It reads a body of any size, so the limit is set here.
      app.hono.on(['GET', 'POST'], `${basePath}/*`, bodyLimit({ maxSize: options.maxBody ?? 100_000 }), (c) =>
        auth.handler(c.req.raw),
      )
    },
    // A service calls `auth.api.banUser()` and writes no `try`: what better-auth refuses is
    // answered with its status and message, and its code as a field.
    mapError(error) {
      if (!isAPIError(error)) return undefined
      return new HttpException({ detail: error.message, code: error.body?.code }, error.statusCode)
    },
  }
}

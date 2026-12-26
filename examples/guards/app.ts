/**
 * Guards: who may call a route, with a guard of your own, @Public(), @Roles(), and the
 * signed-in user passed from the guard to the handler.
 *
 * Guide: docs/guards.md
 *
 * Not like Nest: `@Public()` is built in, so do not write your own with `SetMetadata`.
 * There is no `Reflector`: a guard reads metadata with `context.getMetadata()`. The request
 * is `context.c`, the Hono context, not `context.switchToHttp().getRequest()`. There is no
 * `request.user`: a typed key from `createContextKey` carries the user to the handler.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  createContextKey,
  Delete,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Public,
  ROLES_KEY,
  Roles,
  UnauthorizedException,
} from 'hinojs'
import type { Context } from 'hono'

interface User {
  name: string
  roles: string[]
}

// Set by the guard, read by guards after it and by handlers. Both sides have the type User.
export const CurrentUser = createContextKey<User>('user')

@Injectable()
export class Sessions {
  private users = new Map<string, User>([
    ['token-of-ada', { name: 'ada', roles: ['admin'] }],
    ['token-of-bob', { name: 'bob', roles: [] }],
  ])

  userFor = (token: string | undefined) => (token ? this.users.get(token) : undefined)
}

// A guard class is created by Hino, so it can inject.
@Injectable()
export class AuthGuard implements CanActivate {
  private sessions = inject(Sessions)

  canActivate(context: ExecutionContext) {
    const token = context.c.req.header('authorization')?.replace(/^Bearer /, '')
    const user = this.sessions.userFor(token)
    // Throw for a 401. Returning false is a 403.
    if (!user) throw new UnauthorizedException('Sign in first', { headers: { 'www-authenticate': 'Bearer' } })
    CurrentUser.set(context.c, user)
    return true
  }
}

export class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const needed = context.getMetadata<string[]>(ROLES_KEY)
    if (!needed) return true
    const { roles } = CurrentUser.get(context.c)
    return needed.some((role) => roles.includes(role))
  }
}

@Controller('reports')
export class ReportController {
  // No guard runs for a public route.
  @Public()
  @Get('status')
  status(_input: Input, c: Context) {
    // The guard did not run, so the user may be missing: find(), not get().
    return { open: true, signedIn: CurrentUser.find(c) !== undefined }
  }

  @Get('mine')
  mine(_input: Input, c: Context) {
    return { owner: CurrentUser.get(c).name }
  }

  @Roles('admin')
  @Delete(':id')
  remove() {}
}

export const options = {
  controllers: [ReportController],
  // For every route that is not @Public(), in this order. @UseGuards() adds more to a
  // controller or to one route.
  guards: [AuthGuard, RolesGuard],
  // Boot fails if a route has neither a guard nor @Public().
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

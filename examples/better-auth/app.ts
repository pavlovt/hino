/**
 * Sign-in with better-auth, as a small project: accounts, a user's own notes and an admin
 * area. better-auth keeps the users, passwords and sessions and serves the sign-in routes;
 * Hino's guards, `@Public()` and `@Roles()` decide who reaches a handler.
 *
 * Guides: docs/guards.md, docs/plugins.md, docs/repositories.md. The files: README.md.
 *
 * Not like Nest: no Passport, no strategy class, no `AuthModule.forRoot()` and no
 * `@Session()` parameter. session.ts is the whole integration: a provider, a typed request
 * value, two guards and a plugin of a few lines. Hino has no package for better-auth yet.
 */
import { type AppOptions, Controller, createApp, Get, type Input, inject, Public } from 'hino'
import { databaseErrors } from 'hino/drizzle'
import type { Context } from 'hono'
import { z } from 'zod'
import { AdminController, User } from './admin.js'
import { NoteController } from './notes.js'
import { betterAuthRoutes, RolesGuard, Session, Sessions, SignedIn } from './session.js'

const status = { response: z.object({ signedIn: z.boolean(), name: z.string().optional() }) }
const me = { response: User }

@Controller()
export class AccountController {
  private sessions = inject(Sessions)

  // No guard runs for a public route, so the handler asks for the session itself.
  @Public()
  @Get('status', status)
  async status(_input: Input<typeof status>, c: Context) {
    const session = await this.sessions.read(c)
    return { signedIn: session !== null, name: session?.user.name }
  }

  // The guard has run: the session is there, and it has a type.
  @Get('me', me)
  me(_input: Input<typeof me>, c: Context) {
    return Session.get(c).user
  }
}

export const options = {
  controllers: [AccountController, NoteController, AdminController],
  // Sign-up, sign-in and sign-out are better-auth's own routes, under /api/auth.
  plugins: [betterAuthRoutes()],
  // For every route that is not @Public(), in this order.
  guards: [SignedIn, RolesGuard],
  // Boot fails if a route has neither a guard nor @Public().
  requireGuards: true,
  health: true,
  mapError: databaseErrors(),
} satisfies AppOptions

export const buildApp = () => createApp(options)

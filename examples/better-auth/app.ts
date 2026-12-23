/**
 * Sign-in with better-auth, as a small project: accounts, a user's own notes and an admin
 * area. better-auth keeps the users, passwords and sessions and serves the sign-in routes;
 * Hino's guards, `@Public()` and `@Roles()` decide who reaches a handler.
 *
 * Guides: docs/better-auth.md, docs/auth.md, docs/repositories.md. The files: README.md.
 *
 * Not like Nest: no Passport, no strategy class, no `AuthModule.forRoot()` and no
 * `@Session()` parameter. `betterAuthPlugin()` of `hinojs/better-auth` serves better-auth's
 * routes and reads the session for the guards of `hinojs/auth`. better-auth's configuration
 * stays a plain `betterAuth()` call, in auth.ts.
 */
import { type AppOptions, Controller, createApp, Get, type Input, inject, Public } from 'hinojs'
import { Auth, RolesGuard, SignedIn } from 'hinojs/auth'
import { betterAuthPlugin } from 'hinojs/better-auth'
import { databaseErrors } from 'hinojs/drizzle'
import type { Context } from 'hono'
import { z } from 'zod'
import { AdminController, User } from './admin.js'
import { makeAuth } from './auth.js'
import { Env } from './config.js'
import { Database } from './database.js'
import { NoteController } from './notes.js'
import { Session } from './session.js'

const status = { response: z.object({ signedIn: z.boolean(), name: z.string().optional() }) }
const me = { response: User }

@Controller()
export class AccountController {
  private auth = inject(Auth)

  // No guard runs for a public route, so the handler asks for the session itself.
  @Public()
  @Get('status', status)
  async status(_input: Input<typeof status>, c: Context) {
    const session = await this.auth.find(c, Session)
    return { signedIn: session !== undefined, name: session?.user.name }
  }

  // The guard has run: the session is there, and it has a type.
  @Get('me', me)
  me(_input: Input<typeof me>, c: Context) {
    return Session.get(c).user
  }
}

export const options = {
  controllers: [AccountController, NoteController, AdminController],
  plugins: [
    // Sign-up, sign-in and sign-out are better-auth's own routes, under /api/auth. The plugin
    // serves them, and reads the session when a guard asks.
    betterAuthPlugin({
      // At boot, so the database and the secret come from providers.
      auth: () => {
        const env = inject(Env)
        return makeAuth(inject(Database).db, { secret: env.BETTER_AUTH_SECRET, url: env.BETTER_AUTH_URL })
      },
      // better-auth's routes take small JSON bodies. The default is 1 MB.
      bodyLimit: 100_000,
    }),
  ],
  // For every route that is not @Public(), in this order. SignedIn answers 401 without a
  // session, and RolesGuard checks @Roles() against `user.role`.
  guards: [SignedIn, RolesGuard],
  // Boot fails if a route has neither a guard nor @Public().
  requireGuards: true,
  health: true,
  mapError: databaseErrors(),
} satisfies AppOptions

export const buildApp = () => createApp(options)

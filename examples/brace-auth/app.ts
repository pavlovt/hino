/**
 * Sign-in with brace-auth: passwords, sessions, API keys and forced two-factor login come from
 * the library, and braceAuthPlugin() tells the guards of Hino who is calling.
 *
 * Guide: docs/brace-auth.md
 *
 * Not like Nest: no Passport. `braceAuthPlugin()` is the whole wiring; a handler reads the
 * user with a key from `userKey()`, and `@Roles()` works as with any other sign-in.
 *
 * The database is SQLite of Node itself, in memory unless `DATABASE_FILE` is set. Node 22.13
 * or later has `node:sqlite` without a flag; 22.12 needs `--experimental-sqlite`.
 */
import { DatabaseSync } from 'node:sqlite'
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type OnApplicationShutdown,
  Public,
  Roles,
} from 'hinojs'
import { RolesGuard, SignedIn } from 'hinojs/auth'
import { apiKeyOf, braceAuthPlugin, braceAuthToken, TwoFactorReady, userKey } from 'hinojs/brace-auth'
import type { Context } from 'hono'
import { z } from 'zod'
import { type Auth, makeAuth, type User } from './auth.js'

export const CurrentUser = userKey<Auth>()
// The instance itself, for a service that calls it: `inject(Accounts)`.
export const Accounts = braceAuthToken<Auth>()

@Injectable()
export class Database implements OnApplicationShutdown {
  readonly sql = new DatabaseSync(process.env.DATABASE_FILE ?? ':memory:')

  onApplicationShutdown() {
    this.sql.close()
  }
}

const byUser = { params: z.object({ id: z.string() }) }

@Controller('account')
export class AccountController {
  private accounts = inject(Accounts)

  @Get()
  me(_input: Input, c: Context) {
    // The record of the key the request came with, or nothing for a session.
    return { email: CurrentUser.get(c).email, via: apiKeyOf<Auth>(c)?.name ?? 'session' }
  }

  @Roles('admin')
  @Get('users/:id/two-factor', byUser)
  async twoFactor({ params }: Input<typeof byUser>) {
    return { setUpNeeded: await this.accounts.mustSetUpTwoFactor(params.id) }
  }

  @Public()
  @Get('status')
  status() {
    return { open: true }
  }
}

export const options = ({ twoFactorRequired = false } = {}) =>
  ({
    controllers: [AccountController],
    providers: [Database],
    plugins: [
      braceAuthPlugin({
        // Runs once at boot, so the database comes from a provider.
        auth: () => makeAuth(inject(Database).sql, { twoFactorRequired }),
        roles: (user: User) => [user.role],
        // Takes `x-api-key` beside the sessions.
        apiKeys: true,
        // What the library refuses is a problem document, as your own errors are.
        problems: true,
      }),
    ],
    // TwoFactorReady turns away a user who has to set up a second factor and has not.
    guards: [SignedIn, TwoFactorReady, RolesGuard],
    requireGuards: true,
  }) satisfies AppOptions

export const buildApp = () =>
  createApp(options({ twoFactorRequired: process.env.TWO_FACTOR_REQUIRED === 'true' }))

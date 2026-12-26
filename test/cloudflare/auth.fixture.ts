// Better Auth on a Worker, set up as examples/better-auth does it for Node, for data.workers.ts.
import { drizzle } from 'drizzle-orm/node-postgres'
import { Controller, Get, type Input, inject, UseGuards } from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { betterAuthPlugin, sessionKey } from 'hinojs/better-auth'
import { Bindings, createWorker } from 'hinojs/cloudflare'
import { defineDatabase } from 'hinojs/drizzle'
import type { Context } from 'hono'
import { type AuthInstance, makeAuth } from '../../examples/better-auth/auth.js'
import { relations } from '../../examples/better-auth/schema.js'

const { Database } = defineDatabase(relations, () =>
  drizzle(inject(Bindings).HYPERDRIVE.connectionString, { relations }),
)

const Session = sessionKey<AuthInstance>()

@Controller('me')
@UseGuards(SignedIn)
class AccountController {
  @Get()
  me(_: Input, c: Context) {
    return { email: Session.get(c).user.email }
  }
}

export default createWorker({
  controllers: [AccountController],
  providers: [Database],
  plugins: [
    betterAuthPlugin({
      auth: () =>
        makeAuth(inject(Database).db, {
          secret: 'a-secret-of-more-than-thirty-two-characters',
          url: 'http://app.test',
        }),
    }),
  ],
})

/** The API of the tracker. It knows nothing of Next.js, SvelteKit or Nuxt. */
import { type AppOptions, inject } from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { betterAuthPlugin } from 'hinojs/better-auth'
import { databaseErrors } from 'hinojs/drizzle'
import { diskStorage, storage } from 'hinojs/storage'
import type { MiddlewareHandler } from 'hono'
import { api } from './api.js'
import { makeAuth } from './auth.js'
import { Env } from './config.js'
import { Database, LocalMigrations } from './database.js'

/**
 * An answer is for the one who asked, so no cache that others share may keep it. Not `no-store`: torioki
 * would then keep nothing either. An answer that says something of its own keeps it.
 */
const privateAnswers: MiddlewareHandler = async (c, next) => {
  await next()
  if (!c.res.headers.has('cache-control')) c.header('cache-control', 'private, no-cache')
}

export const options = {
  // The web framework serves everything else.
  prefix: 'api',
  controllers: Object.values(api),
  providers: [LocalMigrations],
  plugins: [
    // Sign-up, sign-in and sign-out, under /api/auth.
    betterAuthPlugin({
      auth: () => {
        const env = inject(Env)
        return makeAuth(inject(Database).db, { secret: env.BETTER_AUTH_SECRET, url: env.APP_URL })
      },
      bodyLimit: 100_000,
    }),
  ],
  middleware: [privateAnswers],
  guards: [SignedIn],
  requireGuards: true,
  mapError: databaseErrors(),
} satisfies AppOptions

/** On the disk of this machine. With more than one, use `s3Storage()`. */
export const files = (dir: string) => storage({ adapter: diskStorage(dir) })

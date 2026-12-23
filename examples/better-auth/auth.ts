// better-auth's configuration, and nothing from Hino. better-auth's CLI loads this file by
// itself to write auth-schema.ts, so it must not import hino or a class with decorators.
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth'
import { admin, bearer } from 'better-auth/plugins'

export interface AuthEnv {
  secret: string
  url: string
}

// A function of the database, because the database is a provider: the plugin in app.ts calls
// this at boot. The adapter reads the tables from the database's `relations`, so it takes no schema.
export const makeAuth = (db: Parameters<typeof drizzleAdapter>[0], env: AuthEnv) =>
  betterAuth({
    baseURL: env.url,
    secret: env.secret,
    database: drizzleAdapter(db, { provider: 'pg' }),
    // The session and its user in one query. It needs the relation `session.user`.
    advanced: { database: { joins: true } },
    emailAndPassword: { enabled: true },
    plugins: [
      admin(), // `user.role`, which @Roles() reads, and the endpoints to ban a user
      bearer(), // a client without cookies sends the token in `Authorization`
    ],
  })

export type AuthInstance = ReturnType<typeof makeAuth>

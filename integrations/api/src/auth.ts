// better-auth's configuration. Nothing from Hino in here: better-auth's CLI can load the file.
import { drizzleAdapter } from '@better-auth/drizzle-adapter/relations-v2'
import { betterAuth } from 'better-auth'

export const makeAuth = (db: Parameters<typeof drizzleAdapter>[0], env: { secret: string; url: string }) =>
  betterAuth({
    baseURL: env.url,
    secret: env.secret,
    database: drizzleAdapter(db, { provider: 'pg' }),
    // The session and its user in one query.
    advanced: { database: { joins: true } },
    emailAndPassword: { enabled: true },
  })

export type AuthInstance = ReturnType<typeof makeAuth>

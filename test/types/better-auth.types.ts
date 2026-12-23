// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { admin } from 'better-auth/plugins'
import type { Context } from 'hono'
import type { Auth } from '../../src/auth/index.js'
import { betterAuthPlugin, betterAuthToken, sessionKey } from '../../src/better-auth/index.js'
import { inject } from '../../src/index.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

const database = memoryAdapter({})
const plain = () => betterAuth({ database, emailAndPassword: { enabled: true } })
const withAdmin = () =>
  betterAuth({
    database,
    plugins: [admin()],
    user: { additionalFields: { team: { type: 'string', required: true } } },
  })

declare const c: Context
declare const service: Auth

// The session has the fields that the instance's plugins and options add.
const Session = sessionKey<ReturnType<typeof withAdmin>>()
const { user, session } = Session.get(c)
const found = await service.find(c, Session)

export type Checks = [
  Expect<Equal<typeof user.email, string>>,
  Expect<Equal<typeof user.role, string | null | undefined>>,
  Expect<Equal<typeof user.team, string>>,
  Expect<Equal<typeof session.impersonatedBy, string | null | undefined>>,
  Expect<Equal<typeof found, typeof Session extends { get(c: Context): infer S } ? S | undefined : never>>,
]

// Without admin() there is no role to read.
const Plain = sessionKey<ReturnType<typeof plain>>()
// @ts-expect-error `role` comes with the admin plugin
Plain.get(c).user.role
Plain.get(c).user.email

// `roles` gets the session's type from the `auth` function, with no generic written.
betterAuthPlugin({ auth: withAdmin, roles: ({ user }) => [user.team, user.role ?? 'user'] })
betterAuthPlugin({ auth: async () => withAdmin(), roles: false, bodyLimit: false })
// @ts-expect-error a session of this instance has no `plan`
betterAuthPlugin({ auth: withAdmin, roles: ({ user }) => [user.plan] })
// @ts-expect-error `auth` is a function that returns the instance, so that it can inject
betterAuthPlugin({ auth: withAdmin() })
// @ts-expect-error not a better-auth instance
betterAuthPlugin({ auth: () => ({ handler: () => new Response() }) })

// The token has the instance's type, with the endpoints of its plugins.
const BetterAuth = betterAuthToken<ReturnType<typeof withAdmin>>()
export async function ban(userId: string) {
  await inject(BetterAuth).api.banUser({ body: { userId }, headers: c.req.raw.headers })
  // @ts-expect-error not an endpoint of this instance
  await inject(BetterAuth).api.createOrganization({})
}

// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context } from 'hono'
import { type Auth, auth, callerKey, signedInAs } from '../../src/auth/index.js'
import { jwtAuth } from '../../src/auth/jwt.js'
import { createContextKey } from '../../src/index.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

interface User {
  id: number
  roles: string[]
}
interface Claims {
  sub: string
  role: 'admin' | 'member'
}

declare const c: Context
declare const service: Auth
declare const lookUp: (c: Context) => User | null

// The handler's side: the key gives the type, with no cast.
const Caller = callerKey<User>()
const caller = Caller.get(c)
const maybe = Caller.find(c)

// A public route: one call, with the key's type.
const found = await service.find(c, Caller)
const raw = await service.caller(c)
// @ts-expect-error a key of another request value is not the caller's key
await service.find(c, createContextKey<User>('user'))

export type Checks = [
  Expect<Equal<typeof caller, User>>,
  Expect<Equal<typeof maybe, User | undefined>>,
  Expect<Equal<typeof found, User | undefined>>,
  Expect<Equal<typeof raw, unknown>>,
]

// `roles` gets the caller's type from the authenticator, with no generic written.
auth({ authenticator: () => ({ authenticate: lookUp }), roles: (user) => user.roles })
auth({
  authenticator: () => ({ authenticate: lookUp }),
  // @ts-expect-error roles are strings
  roles: (user) => [user.id],
})
// @ts-expect-error a User has no `role`
auth({ authenticator: () => ({ authenticate: lookUp }), roles: (user) => [user.role] })
// @ts-expect-error the authenticator is a function that returns one, so that it can inject
auth({ authenticator: { authenticate: lookUp } })
auth({ authenticator: async () => ({ authenticate: lookUp, challenge: 'Bearer' }) })

jwtAuth<Claims>({ secret: 'secret', alg: 'HS256', roles: (claims) => [claims.role] })
jwtAuth<Claims>({
  secret: () => 'secret',
  alg: 'RS256',
  cookie: 'session',
  verify: { iss: 'https://shop.example' },
})
// @ts-expect-error `alg` is required
jwtAuth<Claims>({ secret: 'secret' })
// @ts-expect-error not an algorithm
jwtAuth<Claims>({ secret: 'secret', alg: 'none' })
// @ts-expect-error Claims has no `roles`
jwtAuth<Claims>({ secret: 'secret', alg: 'HS256', roles: (claims) => claims.roles })

signedInAs({ id: 1, roles: [] })
signedInAs(null)
signedInAs((c) => (c.req.header('x-test-user') ? { id: 1, roles: [] } : null))

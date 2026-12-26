// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context } from 'hono'
import {
  type Auth,
  type Authenticator,
  auth,
  type CallerPermissions,
  callerKey,
  definePermissions,
  firstOf,
  type PermissionChecks,
  type PermissionNeed,
  signedInAs,
} from '../../src/auth/index.js'
import { jwtAuth, jwtAuthenticator } from '../../src/auth/jwt.js'
import type { GuardLike, InjectionToken } from '../../src/index.js'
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

// Permissions: a resource, an action or a record that is not the application's does not compile.
{
  interface Order {
    id: number
    owner: number
  }
  type Can = { order: { actions: 'read' | 'update'; subject: Order }; report: { actions: 'print' } }
  const { Permission, Access, decide } = definePermissions<Can>()
  const token: InjectionToken<PermissionChecks<Can>> = Access
  const order = null as unknown as Order
  const user = null as unknown as { id: number; role: 'admin' | 'member' }

  class Orders {
    @Permission('order', 'read')
    @Permission('report', 'print')
    both() {}
    // @ts-expect-error a misspelt resource
    @Permission('ordr', 'read')
    resource() {}
    // @ts-expect-error a misspelt action
    @Permission('order', 'raed')
    action() {}
    // @ts-expect-error an action of another resource
    @Permission('order', 'print')
    other() {}
    // @ts-expect-error no action
    @Permission('order')
    none() {}
    // @ts-expect-error the record is not there yet: it is asked about in the handler
    @Permission('order', 'read', order)
    record() {}
  }

  const inHandler = async (access: PermissionChecks<Can>, find: () => Order | undefined) => {
    const may: CallerPermissions<Can> = await access.of(c)
    const yes: boolean = may.can('order', 'update', order)
    may.require('order', 'update', order)
    may.require('report', 'print')
    may.canSome('order', 'update')
    // @ts-expect-error the record is forgotten
    may.can('order', 'update')
    // @ts-expect-error the record is forgotten
    may.require('order', 'update')
    // @ts-expect-error the record may be missing
    may.require('order', 'update', find())
    // @ts-expect-error a record that is still being loaded
    may.require('order', 'update', Promise.resolve(order))
    // @ts-expect-error another record
    may.can('order', 'update', user)
    // @ts-expect-error a report has no records
    may.can('report', 'print', order)
    // @ts-expect-error nor is there one of some
    may.canSome('report', 'print')
    // @ts-expect-error an action of another resource
    may.can('order', 'print', order)
    // @ts-expect-error a misspelt resource
    may.canSome('ordr', 'read')
    // @ts-expect-error a permission is asked of the request, and not of a user
    await access.of(user)
    // Without `await` there is nothing to ask, so the check cannot be left out by mistake.
    const forgotten = access.of(c)
    // @ts-expect-error forgotten await
    forgotten.require('order', 'update', order)
    // @ts-expect-error forgotten await
    if (forgotten.can('order', 'update', order)) return true
    return yes
  }
  // @ts-expect-error without its names nothing is a permission
  definePermissions().Permission('order', 'read')
  // @ts-expect-error a resource has actions
  definePermissions<{ order: { subject: Order } }>()
  // @ts-expect-error a subject that may be left out would never be asked for
  definePermissions<{ order: { actions: 'read'; subject?: Order } }>()
  // @ts-expect-error nor one that may be undefined
  definePermissions<{ order: { actions: 'read'; subject: Order | undefined } }>()
  // @ts-expect-error a misspelt `subject`, without which no record would be asked for
  definePermissions<{ order: { actions: 'read'; subjects: Order }; report: { actions: 'print' } }>()

  // A resource that may be one of several: its actions and its record would be mixed.
  const several = async (kind: 'order' | 'report') => {
    type Two = {
      order: { actions: 'read' | 'update'; subject: Order }
      user: { actions: 'read' | 'ban'; subject: { email: string } }
      report: { actions: 'read' | 'update' }
    }
    const two = definePermissions<Two>()
    const may = null as unknown as CallerPermissions<Two>
    const other = kind as 'order' | 'user'
    // @ts-expect-error the record of an order is forgotten
    may.can(kind, 'update')
    // @ts-expect-error the same
    may.require(kind, 'update')
    // @ts-expect-error an order may not be banned
    may.can(other, 'ban', order)
    // @ts-expect-error nor asked about
    may.canSome(other, 'ban')
    // @ts-expect-error
    two.Permission(kind, 'update')
    // @ts-expect-error written out it is no better
    may.can<'order' | 'report'>(kind, 'update')
    // Once it is known which, it compiles.
    if (kind === 'order') may.can(kind, 'update', order)
    else may.can(kind, 'update')
    // The action may be one of several, as all of them are the resource's.
    may.can('order', kind === 'order' ? 'read' : 'update', order)
    function generic<R extends keyof Two>(resource: R, action: Two[R]['actions']) {
      // @ts-expect-error
      may.can(resource, action)
      // @ts-expect-error
      may.can(resource, action, order)
      // @ts-expect-error
      may.canSome(resource, action)
      // @ts-expect-error
      two.Permission(resource, action)
    }
    return generic
  }
  // An interface is as good as a type.
  interface Declared {
    order: { actions: 'read'; subject: Order }
  }
  definePermissions<Declared>().Permission('order', 'read')

  // The rule: `decide` gives `need` its type, and the caller's type is there, with no annotation.
  const authenticator = () => ({ authenticate: () => user })
  auth({
    authenticator,
    permissions: () => (user) =>
      decide((need) => {
        if (user.role === 'admin') return true
        switch (need.resource) {
          case 'order': {
            const subject: Order | undefined = need.subject
            return subject === undefined || subject.owner === user.id
          }
          case 'report':
            // @ts-expect-error a report has no record
            return need.subject.owner === user.id
        }
      }),
  })
  auth({
    authenticator,
    permissions: () => async (user) => decide((need) => need.action === 'read' && user.role === 'admin'),
  })
  const permits = (user: { id: number }, need: PermissionNeed<Can>) => need.action === 'read' && user.id === 1
  auth({ authenticator, permissions: () => (user) => decide((need) => permits(user, need)) })
  jwtAuth<Claims>({
    secret: 's',
    alg: 'HS256',
    permissions: () => (claims) => decide(() => claims.role === 'admin'),
  })
  // @ts-expect-error a misspelt resource
  auth({ authenticator, permissions: () => () => decide((need) => need.resource === 'ordr') })
  auth({
    authenticator,
    // @ts-expect-error an action of another resource
    permissions: () => () => decide((need) => need.resource === 'order' && need.action === 'print'),
  })
  // What decides is a function, so that a test can ask it, with the same types.
  const answer: boolean = decide((need) => need.action === 'read')({ resource: 'order', action: 'read' })
  // @ts-expect-error a misspelt action
  decide(() => true)({ resource: 'order', action: 'raed' })
  // @ts-expect-error a function made for the questions of another application
  decide((need: PermissionNeed<{ invoice: { actions: 'pay' } }>) => need.action === 'pay')
  // Without decide() nothing says which questions there are, so it is no rule.
  // @ts-expect-error
  auth({ authenticator, permissions: () => () => (need: any) => need.resource === 'ordr' })
  // @ts-expect-error
  auth({ authenticator, permissions: () => () => (need: PermissionNeed<Can>) => need.action === 'read' })
  // @ts-expect-error
  auth({ authenticator, permissions: () => async () => () => true })
  // @ts-expect-error what decides must not be async
  auth({ authenticator, permissions: () => () => decide(async (need) => need.action === 'read') })
  auth({
    authenticator,
    // @ts-expect-error neither yes nor no
    permissions: () => () => decide((need) => (need.action === 'read' ? true : undefined)),
  })
  // @ts-expect-error a step is missing
  auth({ authenticator, permissions: () => (user) => user.role === 'admin' })
  // @ts-expect-error another step is missing
  auth({ authenticator, permissions: () => decide((need) => need.action === 'read') })
  // @ts-expect-error a list of names is not a rule
  auth({ authenticator, permissions: () => () => ['order:read'] })

  const guard: GuardLike = Permission('order', 'read').guard
  const asks: { resource: string; action: string } = Permission('order', 'read').guard.permission
  void [Orders, inHandler, several, token, guard, asks, answer]
}

// firstOf: the caller is one of theirs, and each but the last can say what is its own.
{
  const keys = {
    has: (c: Context) => c.req.header('x-api-key') !== undefined,
    authenticate: () => ({ machine: 'printer' }),
  }
  const sessions = { authenticate: async () => ({ user: 'ada' }) }
  const both = firstOf(keys, sessions)
  const typed: Authenticator<{ machine: string } | { user: string }> = both
  // @ts-expect-error the caller may be a machine
  const wrong: Authenticator<{ user: string }> = both
  // @ts-expect-error the first cannot say whether the request has its credentials
  firstOf(sessions, keys)
  // @ts-expect-error one is not several
  firstOf(keys)
  const three = firstOf(keys, jwtAuthenticator<{ sub: string }>({ secret: 's', alg: 'HS256' }), sessions)
  const all: Authenticator<{ machine: string } | { sub: string } | { user: string }> = three
  void [typed, wrong, all]
}

# Permissions: who may do what

`@Roles()` asks who the caller is. A permission asks what they may do: an action on a kind of
thing, `update` an `order`, and then on **this** order. One function of your application decides, and
`hinojs/auth` asks it, in front of a route and in the handler.

```ts
import { auth, definePermissions } from 'hinojs/auth'

// access.ts: the kinds of things, what can be done to them, and what one of them is
type Can = {
  order: { actions: 'read' | 'update' | 'refund'; subject: Order }
  report: { actions: 'read' }
}
export const { Permission, Access, decide } = definePermissions<Can>()

// The rule. Without a `subject` the question is: may the user do this to some order at all?
export const permits = (user: User) =>
  decide((need) => {
    if (user.role === 'admin') return true
    // What a user may do, by name. All else is refused, also an action that is added next year.
    if (need.resource === 'order' && (need.action === 'read' || need.action === 'update')) {
      return need.subject === undefined || need.subject.owner === user.id
    }
    return false
  })

// orders.ts
const one = { params: z.object({ id: z.coerce.number() }) }

@Controller('orders')
class OrderController {
  private orders = inject(Orders)
  private access = inject(Access)

  @Permission('order', 'update') // 1. may the caller update some order?
  @Patch(':id', one)
  async update({ params }: Input<typeof one>, c: Context) {
    const order: Order = await this.orders.get(params.id)
    const may = await this.access.of(c)
    may.require('order', 'update', order) // 2. and this one?
    return this.orders.update(order)
  }
}

// app.ts
const app = await createApp({
  controllers: [OrderController],
  plugins: [
    auth<User>({
      authenticator: () => inject(Sessions),
      permissions: () => permits,
    }),
  ],
})
```

> **Name what is allowed, and end with `false`.** A rule that ends with "or it is their own" allows the
> owner every action, also a `refund` that you add later. [shop](../examples/shop/app.ts), in its `access.ts`, has a
> `switch` that does not compile until a new action has its line.

> **The decorator has not checked the record.** It runs before anything is loaded, so it cannot know
> which order it is. A route with `@Permission('order', 'update')` and nothing in its handler lets every
> user who has an order update everybody's. A route that takes the id of a record needs both steps.

The [permissions example](../examples/permissions/app.ts) is this as a tested app.

## The names

`definePermissions<Can>()` takes a type and nothing else. The names are yours: Hino knows no `create`,
`own` or `any`. `actions` are the actions of that one resource, and `subject` is the type of one
record; leave it out for a thing that has none, such as a report.

| | |
|---|---|
| `@Permission('order', 'read')` | on a route or a controller: may the caller do this to some order |
| `const may = await access.of(c)` | in a handler, with `private access = inject(Access)`: what the caller may do |
| `may.require('order', 'read', order)` | goes on, or is the `401` or the `403` |
| `may.can('order', 'read', order)` | `true` or `false`, and `false` without a caller |
| `may.canSome('order', 'read')` | the decorator's question, for a button or a menu |
| `decide((need) => …)` | in [the rule](#the-rule): gives `need` the types of `Can` |
| `Permission('order', 'read').guard` | the guard, for a [mounted router](controllers.md#a-router-behind-guards): `mount: [{ path, router, guards: [Permission('order', 'read').guard] }]` |

These do not compile: a misspelt resource or action, an action of another resource, `can` and `require`
**without the record**, with one that may be `undefined`, or with a record of another kind, a
resource that may be one of several (`'order' | 'report'`: check which it is first), and a forgotten
`await`. Neither does a `Can` with `subject?:` or a key other than these two.

Without types, as in JavaScript or behind an `any`, two things differ. A record that is `undefined` or
`null` is a `500`. A call that **leaves the record out**, `may.can('order', 'update')`, is the wider
question, and says `true` to everybody who may update some order.

## At the route

- **`@Permission()` brings its guard**, so there is none to list and none to forget. No caller is a
  `401`; a caller who may not is a `403`, which does not say what is missing.
- It is for routes. On a method that is no route, or in a service, it would do nothing, so
  [the app does not start](guards.md#where-guards-apply).
- Several on one route are all needed, and so are the controller's and the method's. That is not as with
  `@Roles()`, where the method's take the place of the controller's. With `@Roles()` on the route,
  both rules hold. A subclass [keeps those of its base class](guards.md#where-guards-apply).
- `@Public()` on a method opens it, also in a controller with `@Permission()`. The two on the same
  method, or `@Permission()` in a controller that is `@Public()`, stop the boot. So does
  `@Permission()` in an app without an auth plugin or without `permissions`.
- For a [WebSocket](websockets.md) and an [`@Sse()` stream](streaming.md) it is checked once, before they
  open. An [MCP tool](mcp.md) is
  checked with every call.

## The record

Where several routes take the id of a record, load it in one place, which also asks. Then no route
can forget it:

```ts
@Controller('orders')
class OrderController {
  private orders = inject(Orders)
  private access = inject(Access)

  @Permission('order', 'read')
  @Get(':id', one)
  read({ params }: Input<typeof one>, c: Context) {
    return this.order(c, params.id, 'read')
  }

  /** The one way to an order in this controller. */
  private async order(c: Context, id: number, action: Can['order']['actions']) {
    const order = await this.orders.get(id)
    const may = await this.access.of(c)
    may.require('order', action, order)
    return order
  }
}
```

- **A `403` says that the record exists.** Where that is a secret, answer as for one that does not:
  `if (!may.can('order', 'read', order)) throw new NotFoundException()`.
- **For a list, put the rule in the query**, `where owner = …`. Asking about each row reads them all, and
  breaks the pages.
- What the body changes is a question too: whoever may update their order may not give it to
  somebody else. Leave `owner` out of the body's schema, or ask about it.
- In a service, take `may` as a parameter, or pass the context. The rule needs the request.

A test finds a route that forgot, since it asks as somebody who owns nothing:

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('no route gives an order to a stranger', async () => {
  const app = await createTestApp({ ...options, overrides: [signedInAs({ id: 9, role: 'member' })] })
  for (const { method, path } of app.routes().filter((route) => route.path.startsWith('/orders/:id'))) {
    const answer = await app.request(path.replace(':id', '1'), { method })
    expect(answer.status, `${method} ${path}`).toBe(403)
  }
})
```

A route with a body needs a valid one here, as in the example: without it the answer is a `400`.

## The rule

`permissions` is three functions in each other, so that what is slow happens once and the check itself
needs no `await`:

```ts
const plugin = auth<User>({
  authenticator: () => inject(Sessions),
  permissions: () => {
    const grants: { of(role: string): Promise<string[]> } = inject(Grants) // once, at boot
    return async (user, c) => {
      const has = await grants.of(user.role) // once for a request
      return decide((need) => has.includes(`${need.resource}:${need.action}`)) // each question
    }
  },
})
```

- **Only `true` passes.** An answer that is neither `true` nor `false`, such as a promise, is a `403` with
  an error in the log. An error that the rule throws is a `500`. Nobody passes by mistake.
- The second function is asked once for a request, and only when something needs a permission. It
  gets the caller and the request, `(user, c)`, and may be async. In a GraphQL mutation it is asked again for each field of
  `Mutation`, with the same caller: a right that it loads itself counts at once, and one that is in `user` does not.
- **`decide()` is the one of your `definePermissions()`.** It gives `need` its type, so that a misspelt
  resource does not compile in the rule either, and a rule without it does not compile at all.
- `need.resource === 'order'` tells the compiler which actions there are and that the subject is an
  `Order`. It may be `undefined`, so the rule has to say what it answers without a record: **`true` when
  the caller may do it to some**, or the decorator refuses those who own one.
- While a WebSocket or an `@Sse()` stream is open, `await access.of(c)` asks with every call who the caller
  is now, with the headers that opened it, and then the second function. So a permission or a role that
  was taken away, a session that has ended, a ban and an expired token count with the next call, as far as your
  authenticator reads them from where they are kept: claims in a token stay as they were signed until
  it expires. Call it again before what matters, and do not keep `may`. For a stream that begins with its first event; one that
  you send as a `Response` of your own keeps the first answer.
  - Each call costs what a request's does, often a query for the session and one for the rule. For
    many messages at a time ask once.
  - `Caller.get(c)` and `inject(Auth).caller(c)` stay the caller who opened it, and so does what a guard
    has put on the request.
  - Without a caller `can()` is `false` and `require()` a `401`. It closes nothing: that is
    [`disconnect()`](websockets.md#signing-out) or your handler.
  - An authenticator whose credentials count only once, such as a ticket, says so with
    [`once`](auth.md#your-own-authenticator): then the caller stays the one who opened it.

`permissions` is an option of `auth()`, `jwtAuth()`, [`betterAuthPlugin()`](better-auth.md) and
[`braceAuthPlugin()`](brace-auth.md). With several kinds of credentials it is one rule for
[all callers](auth.md#several-kinds-of-credentials).

## Tests

What `decide()` returns is a function, so most of the rule is tested without an app:
`permits(bob)({ resource: 'order', action: 'read' })` is `true`. `signedInAs()` puts a caller in the
authenticator's place and leaves the rule as it is, so the routes are tested with the real one.

`app.routes()` knows the permissions: the guard that `@Permission('order', 'read')` brings has a field
`permission`, which is `{ resource: 'order', action: 'read' }`. So a test can say that every route has
one:

```ts
const without = app
  .routes()
  .filter((route) => !route.public && !route.guards.some((guard) => 'permission' in guard))
expect(without.map((route) => route.path)).toEqual([])
```

## With an engine

Hino has no engine for permissions and needs none: whatever answers yes or no goes behind the rule.
Each of these was run with the version named.

### CASL

`@casl/ability` 7.1. The ability is made once for a request, and each question goes to it:

```ts
import { AbilityBuilder, createMongoAbility, subject } from '@casl/ability'

export function abilityFor(user: User) {
  const { can, cannot, build } = new AbilityBuilder(createMongoAbility)
  can('read', ['order', 'report'])
  can('update', 'order', user.role === 'admin' ? {} : { owner: user.id })
  cannot('update', 'order', { locked: true })
  return build()
}

const plugin = auth<User>({
  authenticator: () => inject(Sessions),
  permissions: () => (user) => {
    const ability = abilityFor(user)
    return decide((need) =>
      ability.can(need.action, need.subject ? subject(need.resource, { ...need.subject }) : need.resource),
    )
  },
})
```

- `subject()` writes the kind into the object it gets, so it gets a copy. A record that is an instance
  of a class needs its getters copied too.
- Without a record CASL answers whether some may be, which is what the decorator asks.
- A front end that hides buttons takes the same rules from a route: `return
  packRules(abilityFor(Caller.get(c)).rules)`, with `packRules` of `@casl/ability/extra`, and
  `createMongoAbility(unpackRules(rules))` there.

### accesscontrol

`accesscontrol` 3.1, with its `own` and `any`. Where it knows the owner of a record, it refuses `own`
**without a record**, and the decorator would refuse every member. So the wider question goes to one
that does not check the owner, with the same grants:

```ts
import { AccessControl } from 'accesscontrol'

const grants = [
  { role: 'member', resource: 'order', action: 'read:any', attributes: '*' },
  { role: 'member', resource: 'order', action: 'update:own', attributes: '*' },
  { role: 'admin', resource: 'order', action: 'update:any', attributes: '*' },
]
const some = new AccessControl(grants)
const one = new AccessControl(grants, { policy: { ownerField: 'owner' } })

const plugin = auth<User>({
  authenticator: () => inject(Sessions),
  permissions: () => (user) =>
    decide((need) => {
      const query = need.subject
        ? one.tryCan(user.role, { user, [need.resource]: need.subject })
        : some.tryCan(user.role)
      return query.do(`${need.action}:own`, need.resource).granted
    }),
})
```

`any` also answers for `own`. `ownerField` is compared with `user.id`. `tryCan()` refuses a role that has
no grants, where `can()` throws. For grants in a table, load them in the second function and make the two there.

### better-auth

The roles of better-auth's `admin()` plugin, defined with its `createAccessControl()`, answer without a
request to the database. They know no records, so the owner is your own line:

```ts no-check
import { createAccessControl } from 'better-auth/plugins/access'
import { adminAc, defaultStatements } from 'better-auth/plugins/admin/access'

const ac = createAccessControl({ ...defaultStatements, order: ['read', 'update'], report: ['read'] })
export const roles = {
  user: ac.newRole({ order: ['read', 'update'] }),
  admin: ac.newRole({ ...adminAc.statements, order: ['read', 'update'], report: ['read'] }),
}

betterAuthPlugin({
  auth: () => makeAuth(inject(Database).db), // with admin({ ac, roles }) among its plugins
  permissions: () => ({ user }) => {
    const names = (user.role ?? 'user').split(',')
    const mine = names.flatMap((name) => (Object.hasOwn(roles, name) ? [roles[name as keyof typeof roles]] : []))
    return decide(
      (need) =>
        mine.some((role) => role.authorize({ [need.resource]: [need.action] }).success) &&
        (need.subject === undefined || names.includes('admin') || need.subject.owner === user.id),
    )
  },
})
```

`auth.api.userHasPermission()` asks the same roles, but it is async, and what decides here is not. It
also lets the users of `adminUserIds` do everything, which `authorize()` does not know.

### An API key of brace-auth

A key acts for its user, and `data` of the key says what it may do less. Both have to agree:

```ts no-check
braceAuthPlugin({
  auth: () => makeAuth(inject(Database).sql),
  apiKeys: true,
  permissions: () => (user, c) => {
    const key = apiKeyOf<AuthInstance>(c) // undefined for a session
    const scopes = key && (Array.isArray(key.data?.scopes) ? key.data.scopes : [])
    const may = permits(user)
    return decide((need) => {
      if (scopes && !scopes.includes(`${need.resource}:${need.action}`)) return false
      return may(need)
    })
  },
})
```

A key is made with `auth.apiKeys.issue(user.id, 'printer', { data: { scopes: ['order:read'] } })`. One
without scopes may do nothing here. The rule must not leave that out: a key without `data` would
else have all the rights of its user.

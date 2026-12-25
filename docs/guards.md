# Guards and access rules

A guard decides whether a request reaches the handler. Return `true` to continue, `false`
for a `403`, or throw an exception.

```ts
import { type CanActivate, type ExecutionContext, Injectable, inject, UnauthorizedException } from 'hinojs'

@Injectable()
class AuthGuard implements CanActivate {
  private sessions = inject(SessionService)

  async canActivate(context: ExecutionContext) {
    const user = await this.sessions.userFor(context.c.req.header('authorization'))
    if (!user) throw new UnauthorizedException('Sign in first')
    context.c.set('user', user)
    return true
  }
}
```

`context.c` is the Hono context. A guard may be a class (created by Hino, so it can
`inject()`), an object with `canActivate`, or a plain function.

The two guards that most applications write, "is there a caller" and "does the caller
have the role", are in `hinojs/auth`, with a typed key for the caller and an authenticator
for JSON Web Tokens: see [Authentication](auth.md). This page is about guards themselves.

## Passing the user to the handler

`c.set('user', user)` has no type: the handler's `c.get('user')` is `any`, and nothing
checks what the guard stored. A context key gives both sides one type:

```ts
import { createContextKey } from 'hinojs'

export const CurrentUser = createContextKey<User>('user')

class AuthGuard implements CanActivate {
  private sessions = inject(SessionService)

  async canActivate(context: ExecutionContext) {
    const user = await this.sessions.userOf(context.c.req.header('authorization'))
    if (!user) return false
    CurrentUser.set(context.c, user)
    return true
  }
}

@Controller('account')
class AccountController {
  @Get('me')
  me(_input: Input, c: Context) {
    return CurrentUser.get(c) // User
  }
}
```

- `get(c)` throws when nothing set the value for this request. That happens on a
  `@Public()` route, where the guard does not run, and it is a `500` whose log names the
  key. On such a route use `find(c)`, which returns `User | undefined`.
- The value is the Hono variable with the key's name, so a key also reads what Hono
  middleware stored: `createContextKey<JwtPayload>('jwtPayload')` after `jwt()`.
- A request-scoped provider reads it from `inject(CONTEXT)`.

## Where guards apply

```ts
const app = await createApp({ controllers, guards: [AuthGuard] }) // every route

@Controller('admin')
@UseGuards(RolesGuard) // every route of this controller
class AdminController {
  @Get('audit')
  @UseGuards(AuditGuard) // this route
  audit() {}
}
```

They run in that order: app, controller, route. Guards run after middleware and before
validation.

## Public routes

`@Public()` on a route or a controller means no guards run for it. The one exception is
[`webhookSignature()`](webhooks.md), which proves who sent the request and is not about who is
logged in: it runs on a public route too. A guard declared where the `@Public()` is, or below
it, would never run, so the app does not start: a guard of a route with `@Public()`, or of a
controller that is `@Public()`. The same holds for a mounted router with `public: true`.

```ts
@Public()
@Post('login')
login() {}
```

## Roles and other metadata

`@Roles()` records what a route needs. `RolesGuard` of [`hinojs/auth`](auth.md#roles) checks
it against the caller's roles. The core does not know your users, so without `hinojs/auth`
the check is a guard of yours:

```ts
import { ROLES_KEY, Roles } from 'hinojs'

class RolesGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const needed = context.getMetadata<string[]>(ROLES_KEY)
    if (!needed) return true
    const user = context.c.get('user')
    return needed.some((role) => user.roles.includes(role))
  }
}

@Controller('admin')
@UseGuards(RolesGuard)
@Roles('admin')
class AdminController {
  @Get('profile')
  @Roles('admin', 'support') // a route value replaces the controller value
  profile() {}
}
```

For your own rules, `createDecorator` makes a typed decorator and `@SetMetadata` stores any
value:

```ts
const Plan = createDecorator<'free' | 'pro'>()

@Controller('reports')
class ReportController {
  @Plan('pro')
  @Get('export')
  export() {}
}

class PlanGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const plan = context.getMetadata(Plan.KEY) // 'pro' on the route above, undefined without @Plan()
    return plan !== 'pro' || CurrentUser.get(context.c).plan === 'pro'
  }
}
```

## Refuse to boot with an undeclared route

With `requireGuards`, a route that has no guard and is not `@Public()` stops the app from
starting:

```ts
const app = await createApp({ controllers, requireGuards: true })
```

```
hino: `requireGuards` is on, and these routes have neither a guard nor @Public():
  GET /reports/export (ReportController.export)
```

A new route can then never be open by accident. The same holds for a plain Hono router that
Hino mounts: see [A router behind guards](controllers.md#a-router-behind-guards).

## Paths that have no route

A path that no route answers is a `404`, and no guard runs for it. So a caller who is not
signed in gets `401` from `GET /keys` and `404` from `GET /keys/nope`, and can tell from the
answers which routes exist. `guardUnknownPaths` asks the guards first:

```ts
const app = await createApp({ controllers, guards: [AuthGuard], guardUnknownPaths: true })
```

Under a controller's prefix the app's guards and the controller's own are asked; anywhere
else under the app's `prefix`, the app's `guards`. A caller who passes them gets the `404`.
The guards of a single route are not asked, since no route was chosen, and a `@Public()`
controller adds none. In such a guard `context.route.handlerName` is `'(no route)'`.

It also covers what is added to `app.hono` after `createApp` under those paths: a plain
route there is behind the same guards.

## Audit the routes

Routes are data. This prints every route with its access rule:

```ts
for (const route of app.routes()) {
  const rule = route.public ? 'public' : `${route.guards.length} guard(s)`
  console.log(route.method, route.path, rule, route.metadata.get(ROLES_KEY) ?? '')
}
```

## Example

The [guards example](../examples/guards/app.ts) has a guard, public routes, roles and a typed key for the
user, with a test. The [auth-jwt example](../examples/auth-jwt/app.ts) does the same with the guards of `hinojs/auth`.

All the examples are described in [Examples](examples.md).

// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context, Next } from 'hono'
import {
  type CanActivate,
  Controller,
  createApp,
  createContextKey,
  type ExecutionContext,
  Get,
  type Middleware,
  NotFoundException,
  Use,
} from '../../src/index.js'

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

interface User {
  id: number
  name: string
}

const CurrentUser = createContextKey<User>('user')

export class SignedIn implements CanActivate {
  canActivate(context: ExecutionContext) {
    CurrentUser.set(context.c, { id: 1, name: 'ada' })
    // @ts-expect-error the value must be a User
    CurrentUser.set(context.c, { id: 1 })
    // @ts-expect-error the value must be a User
    CurrentUser.set(context.c, 'ada')
    return true
  }
}

export function read(c: Context) {
  const user = CurrentUser.get(c)
  const maybe = CurrentUser.find(c)
  type _Checks = [Expect<Equal<typeof user, User>>, Expect<Equal<typeof maybe, User | undefined>>]
  return [user, maybe]
}

class Timing implements Middleware {
  async use(c: Context, next: Next) {
    await next()
    c.header('x-timed', 'yes')
  }
}

class Closed implements Middleware {
  use(c: Context) {
    return c.text('closed', 503)
  }
}

class NotMiddleware {
  run() {}
}

@Controller()
@Use(Timing, async (_c, next) => next())
export class Routes {
  @Get()
  @Use(Closed)
  list() {
    return []
  }

  @Get('wrong')
  // @ts-expect-error a class without use(c, next) is not middleware
  @Use(NotMiddleware)
  wrong() {
    return []
  }
}

export const app = createApp({
  middleware: [Timing],
  mapError: (error) => (error instanceof RangeError ? new NotFoundException() : undefined),
})

export const wrongMapper = createApp({
  // @ts-expect-error a mapper returns an HttpException, a Response or nothing
  mapError: () => 'not found',
})

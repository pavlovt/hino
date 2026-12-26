// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context, Next } from 'hono'
import type { Client } from '../../src/client/index.js'
import {
  type CanActivate,
  Controller,
  createApp,
  createContextKey,
  createDecorator,
  type ExecutionContext,
  Get,
  type Input,
  type Middleware,
  NotFoundException,
  ROLES_KEY,
  Sse,
  sse,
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

@Controller('stream')
export class Streams {
  @Sse()
  @Get('ok')
  async *ok({ signal }: Input) {
    type _Signal = Expect<Equal<typeof signal, AbortSignal>>
    yield { text: 'a' }
    yield sse({ event: 'done', data: { total: 1 } })
  }

  @Sse()
  @Get('promised')
  async promised(): Promise<AsyncIterable<number>> {
    return this.numbers()
  }

  @Sse()
  @Get('response')
  response(_input: Input, c: Context) {
    return c.text('no stream today')
  }

  // @ts-expect-error an @Sse() handler returns an async iterable, not a value
  @Sse()
  @Get('wrong')
  wrong() {
    return { text: 'a' }
  }

  async *numbers() {
    yield 1
  }
}

type Api = { stream: typeof Streams }
declare const client: Client<Api>

export async function readStream() {
  for await (const event of await client.stream.ok()) {
    type _Event = Expect<Equal<typeof event, { text: string } | { total: number }>>
  }
  for await (const value of await client.stream.promised()) {
    type _Value = Expect<Equal<typeof value, number>>
  }
}

// The value of a decorator of one's own keeps its type; any other key gives `unknown`, or what one says.
const Plan = createDecorator<'free' | 'pro'>()
export class PlanGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const plan = context.getMetadata(Plan.KEY)
    const other = context.getMetadata('audit')
    const roles = context.getMetadata<string[]>(ROLES_KEY)
    const checks: [
      Expect<Equal<typeof plan, 'free' | 'pro' | undefined>>,
      Expect<Equal<typeof other, unknown>>,
      Expect<Equal<typeof roles, string[] | undefined>>,
    ] = [true, true, true]
    return checks.length === 3
  }
}

// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { Redis } from 'ioredis'
import { Idempotent, idempotency, redisStore as keyStore } from '../../src/idempotency/index.js'
import { Controller, createContextKey, inject, Post } from '../../src/index.js'
import { Locks, redisStore as lockStore, locks } from '../../src/lock/index.js'

const User = createContextKey<{ id: string }>('user')
const redis = new Redis()

idempotency({ caller: (c) => User.find(c)?.id, store: keyStore(redis) })
idempotency({ caller: async () => 1 })
// @ts-expect-error: whose key it is has to be said
idempotency({})
// @ts-expect-error: a caller is an id. As text, every object is the same caller
idempotency({ caller: (c) => User.find(c) })

locks({ store: lockStore(redis) })
// @ts-expect-error: the store of another plugin
locks({ store: keyStore(redis) })

class Service {
  private locks = inject(Locks)
  async run() {
    const text: string = await this.locks.run('a', async ({ signal, fence }) => `${signal.aborted} ${fence}`)
    // @ts-expect-error: the work returns a number
    const wrong: string = await this.locks.run('a', () => 1, { wait: 10 })
    return [text, wrong]
  }
}

// @ts-expect-error: a decorator for a route, not for a controller
@Idempotent()
@Controller()
class OnClass {
  @Post()
  @Idempotent({ required: false })
  run() {}
}

export { OnClass, Service }

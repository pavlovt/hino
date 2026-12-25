// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { Redis } from 'ioredis'
import { Controller, clientAddress, createApp, createContextKey, Get } from '../../src/index.js'
import { RateLimit, rateLimit, redisStore } from '../../src/rate-limit/index.js'

const User = createContextKey<{ id: number }>('user')

@Controller('things')
@RateLimit({ limit: 1, window: 1000, key: (c) => User.find(c)?.id })
export class Things {
  @Get()
  @RateLimit(false)
  list() {}

  @Get('address')
  @RateLimit({ limit: 1, window: 1000, key: 'address', name: 'strict' })
  address() {}
}

// An ioredis instance is a client for the store as it is.
rateLimit({ limit: 1, window: 1000, store: redisStore(new Redis()), key: async (c) => clientAddress(c) })

rateLimit({ limit: 1, window: 1000, refusals: { limit: 5, statuses: [401, 404] } })
// @ts-expect-error `true` is not a limit for refusals
rateLimit({ limit: 1, window: 1000, refusals: true })
// @ts-expect-error a store counts, and says when the count ends
rateLimit({ limit: 1, window: 1000, store: { hit: async () => 1 } })
// @ts-expect-error a limit needs its window
RateLimit({ limit: 1 })
// @ts-expect-error `true` is not a limit
RateLimit(true)
// @ts-expect-error the only word for a key is 'address'
rateLimit({ limit: 1, window: 1000, key: 'user' })
// @ts-expect-error a key is a string or a number
rateLimit({ limit: 1, window: 1000, key: (c) => User.find(c) })
// @ts-expect-error `true` would trust everyone
createApp({ trustProxy: true })

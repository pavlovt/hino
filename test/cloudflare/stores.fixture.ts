// Two Workers that share the objects of `HinoStore`, for stores.workers.ts. Each has an isolate of its own.
import { Controller, Get, Injectable, type Input, inject, Logger, Post, UseGuards } from 'hinojs'
import { Cache, cache } from 'hinojs/cache'
import {
  Bindings,
  cloudflareQueues,
  createWorker,
  type DurableStoreNamespace,
  durableStores,
  type QueueBinding,
} from 'hinojs/cloudflare'
import { HinoStore as Store } from 'hinojs/cloudflare/objects'
import { Idempotent, idempotency } from 'hinojs/idempotency'
import { Locks, locks } from 'hinojs/lock'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import { Cron, schedule } from 'hinojs/schedule'
import { webhookSignature } from 'hinojs/webhooks'

/** With ways to ring its alarm and to write a row that this version does not know. */
export class HinoStore extends Store {
  ring() {
    return this.alarm()
  }
  plant(row: unknown) {
    ;(this as any).ctx.storage.kv.put('kept', row)
  }
}

declare global {
  namespace Cloudflare {
    interface Env {
      HINO: DurableStoreNamespace
      WORK: QueueBinding
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let runs = 0

@Controller()
class Shop {
  private locks = inject(Locks)
  private cache = inject(Cache)
  private queues = inject(Queues)

  @Get('lock')
  lock() {
    return this.locks.run('shop', async ({ fence }) => {
      await sleep(1500)
      return { fence }
    })
  }

  @Get('limited')
  @RateLimit({ limit: 3, window: 60_000 })
  limited() {
    return { ok: true }
  }

  @Post('pay')
  @Idempotent()
  async pay() {
    const run = ++runs
    await sleep(100)
    return { run }
  }

  @Post('hook')
  @UseGuards(
    webhookSignature({
      secret: 'whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      once: () => durableStores(inject(Bindings).HINO).idempotency,
    }),
  )
  hook() {
    return { run: ++runs }
  }

  @Get('cached')
  cached() {
    return this.cache.getOrSet('time', () => ({ made: crypto.randomUUID() }), { ttl: 60_000, tags: ['t'] })
  }

  @Post('work')
  async addWork() {
    await this.queues.add(Work, { from: 'here' }, { id: 'the-one' })
    return {}
  }

  @Post('changed')
  async changed(_: Input) {
    await this.cache.deleteTags('t')
    return {}
  }
}

const Work = createQueue<{ from: string }>('work')

@Injectable()
class Jobs {
  private logger = inject(Logger)

  @Cron('0 3 * * *', { lock: true })
  nightly() {
    this.logger.info('Nightly ran')
  }

  @Consume(Work)
  async work() {
    this.logger.info('Work ran')
  }
}

const app = createWorker((env) => {
  const stores = durableStores(env.HINO)
  return {
    controllers: [Shop],
    providers: [Jobs],
    plugins: [
      locks({ store: stores.locks }),
      rateLimit({ store: stores.rateLimit, limit: 1000, window: 60_000 }),
      idempotency({ store: stores.idempotency, caller: () => 'ada' }),
      cache({ store: stores.cache }),
      schedule({ lock: stores.schedule }),
      queues({ adapter: cloudflareQueues({ work: env.WORK }, { ids: stores.locks }) }),
    ],
  }
})

/** The functions that `claim` of the cache returned. They stay for the request that stores the value. */
const fills = new Map<string, (value?: string) => unknown>()

/** Calls an object, for stores that are made in the test: what lies between can be made to fail there. */
async function callObject(request: Request, env: Cloudflare.Env): Promise<Response> {
  const { name, method, args } = (await request.json()) as any
  try {
    return Response.json({ answer: await (env.HINO.getByName(name) as any)[method](...args) })
  } catch (error) {
    return Response.json({ error: String(error), name: (error as Error).constructor.name })
  }
}

/** Calls a store here, on workerd, for a test in Node. */
async function call(request: Request, env: Cloudflare.Env): Promise<Response> {
  const { prefix, store, method, args } = (await request.json()) as any
  try {
    if (method === 'fill') {
      await fills.get(args[0])!(args[1])
      return Response.json({})
    }
    const stores: any = durableStores(env.HINO, { prefix })
    const answer = await stores[store][method](...args)
    if (typeof answer !== 'function') return Response.json({ answer })
    const fill = crypto.randomUUID()
    fills.set(fill, answer)
    return Response.json({ fill })
  } catch (error) {
    return Response.json({ error: String(error), name: (error as Error).constructor.name })
  }
}

export default {
  scheduled: app.scheduled,
  queue: app.queue,
  fetch(request: Request, env: Cloudflare.Env, ctx: any) {
    const { pathname } = new URL(request.url)
    if (pathname === '/_store') return call(request, env)
    return pathname === '/_object' ? callObject(request, env) : app.fetch(request, env, ctx)
  },
}

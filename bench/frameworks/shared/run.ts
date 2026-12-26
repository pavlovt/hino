// The start of the measured process, the same for every variant. The group is chosen here and only its
// module is loaded: a process of the group "bare" has no Zod, no `pg` and no `jose` in its memory.
import { serveProbe } from '../../load/probe.js'
import type { Feed } from './feed.js'
import type { Shop } from './shop.js'

export type Group = 'bare' | 'equal'

/** What a variant gets for the group "equal work". */
export interface Services {
  shop: Shop
  feed: Feed
}

/** A server that listens on 127.0.0.1. */
export interface Running {
  port: number
  /** Stops listening. The shop is closed after it. */
  close(): Promise<unknown>
}

export interface Variant {
  /** Not in a variant that is only there for another way of validating. */
  bare?: () => Promise<{ start(): Promise<Running> }>
  equal: () => Promise<{ start(services: Services): Promise<Running> }>
}

export async function run(variant: Variant): Promise<void> {
  if (process.env.BENCH_GROUP === 'bare') {
    if (!variant.bare) throw new Error('This variant has no group "bare"')
    const { port, close } = await (await variant.bare()).start()
    serveProbe({ url: `http://127.0.0.1:${port}`, stop: close })
    return
  }
  const { Shop } = await import('./shop.js')
  const { Feed } = await import('./feed.js')
  // Without a database only its routes fail. The address leads nowhere, for `pg` would else try the usual one.
  const shop = new Shop(process.env.DATABASE_URL || 'postgres://nobody@127.0.0.1:1/none')
  const feed = new Feed()
  const { port, close } = await (await variant.equal()).start({ shop, feed })
  serveProbe({
    url: `http://127.0.0.1:${port}`,
    stop: async () => {
      await close()
      await shop.close()
    },
    counters: () => ({ statements: shop.statements, waited: shop.waited }),
    answers: { publish: () => feed.publish(), readers: () => feed.readers },
  })
}

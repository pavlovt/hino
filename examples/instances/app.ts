/**
 * More than one instance of the app: a cron job that only one of them runs, a slow one that no
 * two of them run at the same time, and a change that all of them hear of over a shared
 * transport such as Redis.
 *
 * Guide: docs/instances.md
 *
 * Not like Nest: no Redis module and no `@nestjs/schedule` add-on for locks. A cron job
 * asks for one with `{ lock: true }`, and `broadcast` is `emit` for every instance. What
 * the instances share is given to the plugins: `memoryLock()`, `memoryStore()` and
 * `memoryTransport()` in tests, `redisLock(redis)`, `redisStore(redis)` and
 * `redisTransport(redis)` in production.
 */
import { type AppOptions, Controller, createApp, Delete, Get, Injectable, type Input, inject } from 'hinojs'
import { createEvent, EventBus, type EventTransport, events, OnEvent } from 'hinojs/events'
import { type HeldLock, type LockStore, locks } from 'hinojs/lock'
import { Cron, type LockAdapter, schedule } from 'hinojs/schedule'
import { z } from 'zod'

export const PriceChanged = createEvent<{ sku: string }>('price.changed')

/** Each instance keeps its own copy of the prices it has read. */
@Injectable()
export class PriceCache {
  private prices = new Map<string, number>()
  reads = 0

  get(sku: string): number {
    let price = this.prices.get(sku)
    if (price === undefined) {
      this.reads += 1 // stands for a query
      price = 100
      this.prices.set(sku, price)
    }
    return price
  }

  // Runs on every instance, so each one drops its own copy.
  @OnEvent(PriceChanged)
  forget(change: { sku: string }) {
    this.prices.delete(change.sku)
  }
}

@Injectable()
export class Reports {
  readonly sent: string[] = []

  // With a lock, one instance sends the report. Without it, each instance would.
  @Cron('0 7 * * *', { lock: true })
  async sendDaily() {
    this.sent.push('daily report')
  }
}

@Injectable()
export class StockImport {
  pages = 0

  // It may take longer than the five minutes to the next one. `'exclusive'` holds a lock while it
  // runs, so that the next tick is skipped on every instance and not on this one alone.
  @Cron('*/5 * * * *', { lock: 'exclusive', name: 'stock-import' })
  async run({ signal }: HeldLock) {
    for (let page = 0; page < 3; page++) {
      signal.throwIfAborted() // the lock was lost: another instance may have begun
      await this.importPage(page)
    }
  }

  protected async importPage(_page: number) {
    this.pages += 1 // stands for a slow request
  }
}

const bySku = { params: z.object({ sku: z.string() }) }

@Controller('prices')
export class PriceController {
  private cache = inject(PriceCache)
  private bus = inject(EventBus)

  @Get(':sku', bySku)
  get({ params }: Input<typeof bySku>) {
    return { sku: params.sku, price: this.cache.get(params.sku) }
  }

  /** The price changed in the database: every instance must read it again. */
  @Delete(':sku/cache', bySku)
  async changed({ params }: Input<typeof bySku>) {
    await this.bus.broadcast(PriceChanged, { sku: params.sku })
  }
}

/** What the instances share. Leave all of it out for an app that runs as one process. */
export interface Shared {
  lock?: LockAdapter
  store?: LockStore
  transport?: EventTransport
}

export const options = (shared: Shared = {}) =>
  ({
    controllers: [PriceController],
    plugins: [
      schedule(shared.lock ? { lock: shared.lock } : {}),
      locks(shared.store ? { store: shared.store } : {}),
      events({ ...(shared.transport && { transport: shared.transport }) }),
    ],
    providers: [Reports, StockImport],
  }) satisfies AppOptions

export const buildApp = (shared?: Shared) => createApp(options(shared))

// What is in stock. The condition is in the statement that writes, so two at once cannot take the last piece.
import { and, eq, gte, sql } from 'drizzle-orm'
import { Injectable, inject } from 'hinojs'
import { createEvent, EventBus } from 'hinojs/events'
import { Database } from './database.js'
import { variants } from './schema.js'

/** The stock of these products is another one now. */
export const StockChanged = createEvent<{ productIds: string[] }>('stock.changed')

@Injectable()
export class Stock {
  private database = inject(Database)
  private bus = inject(EventBus)

  /**
   * Adds each `by`, or takes when it is negative, in a transaction of the caller. Returns the variants as
   * they are then, and the ids of those that have not enough or are gone. Always in the order of the ids:
   * two transactions with the same variants cannot wait for each other. `StockChanged` is sent when the
   * transaction has been committed, and never when it is rolled back.
   */
  async change(changes: readonly { variantId: string; by: number }[]) {
    if (!this.database.inTransaction) throw new Error('Stock.change() needs a transaction')
    const sums = new Map<string, number>()
    for (const { variantId, by } of changes) sums.set(variantId, (sums.get(variantId) ?? 0) + by)
    const changed = new Map<string, typeof variants.$inferSelect>()
    const short: string[] = []
    for (const [id, by] of [...sums].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [variant] = await this.database.db
        .update(variants)
        .set({ stock: sql`${variants.stock} + ${by}` })
        .where(and(eq(variants.id, id), gte(variants.stock, -by)))
        .returning()
      if (variant) changed.set(id, variant)
      else short.push(id)
    }
    const productIds = [...new Set([...changed.values()].map(({ productId }) => productId))]
    if (productIds.length > 0) {
      this.database.afterCommit(() => this.bus.broadcast(StockChanged, { productIds }))
    }
    return { changed, short }
  }
}

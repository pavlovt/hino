import { and, eq, gte, sql } from 'drizzle-orm'
import { ConflictException, Injectable, inject, NotFoundException } from 'hinojs'
import { Cache } from 'hinojs/cache'
import { Repository } from '../database.js'

type Changes = { name?: string; description?: string; price?: number; photo?: string }

@Injectable()
export class ProductService extends Repository('products') {
  private cache = inject(Cache)

  /** Only the first page is kept: nearly everybody asks for it, and nobody can fill the cache with cursors. */
  list(page: { limit: number; cursor?: string | undefined }) {
    if (page.cursor !== undefined) return this.paginate(page)
    return this.cache.getOrSet(`products:first:${page.limit}`, () => this.paginate(page), {
      ttl: 60_000,
      tags: ['products'],
    })
  }

  // `getById` throws for a product that is not there, and then nothing is kept.
  show(id: number) {
    return this.cache.getOrSet(`products:${id}`, () => this.getById(id), { ttl: 60_000, tags: ['products'] })
  }

  async add(product: { sku: string; name: string; description: string; price: number; stock: number }) {
    return this.changed(await this.insert(product))
  }

  async change(id: number, changes: Changes) {
    return this.changed(await this.update(id, changes))
  }

  /** What came in, not the new number: an order may take some between the reading and the writing. */
  async restock(id: number, quantity: number) {
    return this.changed(await this.update(id, { stock: sql`${this.table.stock} + ${quantity}` }))
  }

  /**
   * Takes pieces out of the stock, for an order: call it in its transaction. The condition is in the
   * statement that writes, so two orders at once cannot both take the last piece.
   */
  async take(id: number, quantity: number) {
    const [product] = await this.db
      .update(this.table)
      .set({ stock: sql`${this.table.stock} - ${quantity}` })
      .where(and(eq(this.table.id, id), gte(this.table.stock, quantity)))
      .returning()
    if (!product) throw new ConflictException(`Product ${id} is not available in this quantity`)
    this.forget()
    return product
  }

  private changed<T>(product: T | undefined): T {
    if (product === undefined) throw new NotFoundException('No such product')
    this.forget()
    return product
  }

  /** After the commit: before it, another request would read the old row and keep that. */
  private forget() {
    this.afterCommit(() => this.cache.deleteTags('products'))
  }
}

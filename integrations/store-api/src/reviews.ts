import { Injectable, inject, NotFoundException } from 'hinojs'
import { z } from 'zod'
import { CatalogueService } from './catalogue.js'
import { Repository } from './database.js'
import { check, forbidden } from './errors.js'
import { OrderItems } from './order-rows.js'
import { type Order, type Page, type PageArgs, page } from './page.js'
import type { reviews } from './schema.js'

export type Review = typeof reviews.$inferSelect
/** What everybody may know of a customer. */
export interface Reviewer {
  id: string
  name: string
}

const ReviewInput = z.object({
  productId: z.string(),
  rating: z.number().int().min(1, 'From 1 to 5').max(5, 'From 1 to 5'),
  title: z.string().trim().min(1, 'Give the review a title').max(120, '120 characters at most'),
  text: z.string().trim().max(5000, '5000 characters at most').default(''),
})

const newest: Order<Review> = {
  name: 'REVIEWS',
  direction: 'desc',
  type: 'timestamptz',
  value: ({ createdAt }) => createdAt,
}

@Injectable()
class Users extends Repository('user') {}

@Injectable()
export class ReviewService extends Repository('reviews') {
  private users = inject(Users)
  private bought = inject(OrderItems)
  private catalogue = inject(CatalogueService)

  ofProduct(productId: string, args: PageArgs & { minRating?: number }): Promise<Page<Review>> {
    const where = { productId, rating: { gte: args.minRating ?? 1 } }
    return page(
      args,
      newest,
      (after, limit) =>
        this.findMany({
          where: { ...where, RAW: (table) => after(table.createdAt, table.id) },
          orderBy: { createdAt: 'desc', id: 'desc' },
          limit,
        }),
      () => this.count(where),
    )
  }

  /** The authors of many reviews in one query: ask with their `authorId`. */
  reviewersByIds(ids: readonly string[]): Promise<Reviewer[]> {
    return this.users.findMany({ where: { id: { in: [...ids] } }, columns: { id: true, name: true } })
  }

  private hasBought(userId: string, productId: string) {
    return this.bought.exists({ productId, order: { userId, status: { in: ['PAID', 'SHIPPED'] } } })
  }

  /** Whether `add` would take a review of this customer. Not kept: it is another answer for each caller. */
  async canAdd(authorId: string, productId: string): Promise<boolean> {
    if (!(await this.catalogue.exists(productId))) return false
    if (!(await this.hasBought(authorId, productId))) return false
    return !(await this.exists({ authorId, productId }))
  }

  /** From a customer whose order with the product is paid. The database keeps it at one for each product. */
  async add(authorId: string, input: z.input<typeof ReviewInput>): Promise<Review> {
    const values = check(ReviewInput, input, 'input')
    const { productId } = values
    if (!(await this.catalogue.exists(productId))) throw new NotFoundException('No such product')
    const has = await this.hasBought(authorId, productId)
    if (!has) throw forbidden('NOT_BOUGHT', 'Only who has bought the product can review it')
    return this.insert({ ...values, authorId })
  }
}

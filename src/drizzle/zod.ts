// The schemas of a page, for a route's contract. In a module of their own, so that
// `hino/drizzle` itself imports no schema library.
import { z } from 'zod'

export interface PageQueryOptions {
  /** The `limit` of a request that gives none. Default 20. */
  default?: number
  /** The largest `limit` a request may ask for. Default 100. */
  max?: number
}

/**
 * The `query` schema of a route that returns a page: `?limit=20&cursor=...`. What it parses is
 * what `paginate()` takes: `this.users.paginate({ ...query, orderBy: 'email' })`.
 */
export function pageQuery(options: PageQueryOptions = {}) {
  const max = options.max ?? 100
  return z.object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .default(Math.min(options.default ?? 20, max)),
    cursor: z.string().min(1).optional(),
  })
}

/** The `response` schema of a route that returns a page of `item`: what `paginate()` returns. */
export function pageOf<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
    total: z.number().int().optional(),
  })
}

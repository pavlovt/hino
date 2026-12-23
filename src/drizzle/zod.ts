// The schemas of a page, for a route's contract. In a module of their own, so that
// `hinojs/drizzle` itself imports no schema library.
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

/**
 * The `query` schema of a route that returns a page by its number: `?page=3&limit=20`. What it
 * parses is what `paginateByOffset()` takes.
 */
export function pageNumberQuery(options: PageQueryOptions = {}) {
  const max = options.max ?? 100
  return z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(max)
      .default(Math.min(options.default ?? 20, max)),
  })
}

/** The `response` schema of a route that returns a numbered page of `item`: what `paginateByOffset()` returns. */
export function pagesOf<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item),
    total: z.number().int(),
    page: z.number().int(),
    pages: z.number().int(),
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

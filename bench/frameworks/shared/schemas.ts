// The Zod schemas of the input. There is none for an answer: no variant checks or filters what it sends.
import { z } from 'zod'

const id = z.coerce.number().int().positive().max(2_147_483_647)

export const ById = z.object({ id })

/** `GET /search` */
export const Search = z.object({
  q: z.string().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['name', 'price']).default('name'),
  active: z.stringbool().optional(),
})

/** `POST /items` */
export const Item = z.object({
  name: z.string().min(1).max(100),
  price: z.number().int().nonnegative(),
  tags: z.array(z.string()).max(10).default([]),
})

/** `POST /imports`: the body of 100 KB. */
export const Import = z.object({
  lines: z
    .array(
      z.object({
        sku: z.string().min(1).max(40),
        name: z.string().max(100),
        quantity: z.number().int().positive(),
        price: z.number().int().nonnegative(),
      }),
    )
    .min(1),
})

/** `POST /files`, for the frameworks that have a `File`. */
export const Upload = z.object({ file: z.file() })

/** `GET /orders`, as in examples/orders. The cursor is the `nextCursor` of the page before. */
export const OrderPage = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: id.optional(),
  status: z.enum(['placed', 'confirmed', 'shipped', 'cancelled']).optional(),
  since: z.coerce.date().optional(),
  until: z.coerce.date().optional(),
})

/** `POST /orders`, as in examples/orders. */
export const NewOrder = z.object({
  lines: z
    .array(z.object({ productId: z.number().int().positive(), quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(50)
    .refine((lines) => new Set(lines.map((line) => line.productId)).size === lines.length, {
      error: 'A product may be in an order once',
    }),
})

/** `POST /baskets` */
export const NewBasket = z.object({ total: z.number().int().nonnegative() })

export type Item = z.infer<typeof Item>
export type Import = z.infer<typeof Import>
export type OrderPage = z.infer<typeof OrderPage>
export type NewOrder = z.infer<typeof NewOrder>

/** What `POST /items` answers. */
export const created = (item: Item) => ({ id: 1, ...item })
/** What `POST /imports` answers. */
export const imported = ({ lines }: Import) => ({
  count: lines.length,
  total: lines.reduce((sum, { quantity, price }) => sum + quantity * price, 0),
})

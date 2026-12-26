// The requests of the orders application, for `runLoad()`. The rows they ask for are chosen with a
// fixed start value from the seeded data, so every run and every framework gets the same ones.
import { sign } from 'hono/jwt'
import pg from 'pg'
import { type LoadRequest, type LoadVariant, random } from '../load/index.js'
import { counts } from './seed.js'

export interface RequestOptions {
  /** The database that `seedOrders()` made. */
  database: string
  orders: number
  /** What the application checks tokens with (HS256). */
  secret: string
  seed?: number
  /** How many different rows each kind of request asks for. */
  samples?: number
  /**
   * `nextCursor` of a page far down the list. A cursor belongs to the application, so it is asked
   * for one: `limit=100`, page after page. Without it, no such request is made.
   */
  nextCursor?: (variant: LoadVariant) => Promise<string | null>
}

/** The requests that write. After them the queue has to run empty. */
export const WRITES = ['place']

/** 80% reads and 20% writes, as `weight`. Each can also be sent alone. */
export async function orderRequests(options: RequestOptions): Promise<LoadRequest[]> {
  const { database, orders, secret, seed = 1, samples = 500, nextCursor } = options
  const pick = random(seed)
  const whole = (to: number) => 1 + Math.floor(pick() * to)
  const { products } = counts(orders)

  // An order at random, and its customer: so a customer with many orders also comes often.
  const wanted = Array.from({ length: samples }, () => whole(orders))
  const client = new pg.Client(database)
  await client.connect()
  const { rows } = await client.query<{ id: number; customer: number }>(
    'select o.id, o.customer_id as customer from unnest($1::int[]) with ordinality w(id, n) join orders o on o.id = w.id order by w.n',
    [wanted],
  )
  const { rows: largest } = await client.query<{ customer: number }>(
    'select customer_id as customer from orders group by 1 order by count(*) desc, 1 limit 10',
  )
  await client.end()

  const exp = Math.floor(Date.now() / 1000) + 24 * 3600
  const tokens = new Map<number, string>()
  const as = async (customer: number) => {
    let token = tokens.get(customer)
    if (!token) {
      token = await sign({ sub: String(customer), exp }, secret, 'HS256')
      tokens.set(customer, token)
    }
    return { authorization: `Bearer ${token}` }
  }

  const list: LoadVariant[] = []
  const filtered: LoadVariant[] = []
  const show: LoadVariant[] = []
  const place: LoadVariant[] = []
  for (const { id, customer } of rows) {
    const headers = await as(customer)
    list.push({ path: '/orders?limit=20', headers })
    const status = pick() < 0.5 ? 'cancelled' : 'confirmed'
    const since = `2025-${String(whole(9)).padStart(2, '0')}-01`
    filtered.push({ path: `/orders?limit=20&status=${status}&since=${since}`, headers })
    show.push({ path: `/orders/${id}`, headers })
    const wantedProducts = new Set(Array.from({ length: whole(5) }, () => whole(products)))
    place.push({
      method: 'POST',
      path: '/orders',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        lines: [...wantedProducts].map((productId) => ({ productId, quantity: whole(4) })),
      }),
    })
  }

  const requests: LoadRequest[] = [
    // A hundred products, so nearly every request finds one in the cache.
    {
      name: 'product',
      weight: 35,
      variants: Array.from({ length: 100 }, () => ({ path: `/products/${whole(products)}` })),
    },
    { name: 'list', weight: 15, variants: list },
    { name: 'list-filtered', weight: 10, variants: filtered },
    { name: 'show', weight: 15, variants: show },
    { name: 'place', weight: 20, status: 201, variants: place },
  ]
  if (nextCursor) {
    const deep: LoadVariant[] = []
    for (const { customer } of largest) {
      const headers = await as(customer)
      let cursor: string | null = null
      for (let page = 0; page < 20; page++) {
        const next = await nextCursor({
          path: `/orders?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
          headers,
        })
        if (next === null) break
        cursor = next
      }
      if (cursor) {
        deep.push({ path: `/orders?limit=20&cursor=${encodeURIComponent(cursor)}`, headers })
      }
    }
    if (deep.length > 0) requests.push({ name: 'list-deep', weight: 5, variants: deep })
  }
  return requests
}

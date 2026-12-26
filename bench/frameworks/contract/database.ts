// The requests that need PostgreSQL, with the rows that `seedOrders({ orders: ORDERS, seed: 1 })` makes on
// every machine. The expected rows were read with SQL in psql and written down here, and not taken from an
// answer, so that a mistake in shared/shop.ts shows as well.
import assert from 'node:assert/strict'
import pg from 'pg'
import type { Group } from '../shared/run.js'
import { type ContractRequest, json, post, refused, unauthorized } from './requests.js'
import { bearer } from './tokens.js'

/** Few, so that the tests start soon. The load script takes the sizes of bench/orders. */
export const ORDERS = 1000

const equal: Group[] = ['equal']
const order = (id: number, status: string, total: number, createdAt: string) => ({
  id,
  customerId: 1,
  status,
  total,
  createdAt: `${createdAt}.000Z`,
})

const shipped = [
  order(999, 'shipped', 31791, '2025-12-31T15:14:24'),
  order(997, 'shipped', 38148, '2025-12-30T21:43:12'),
  order(991, 'shipped', 40403, '2025-12-28T17:09:36'),
  order(984, 'shipped', 18840, '2025-12-26T03:50:24'),
  order(983, 'shipped', 63596, '2025-12-25T19:04:48'),
]
const confirmed = [
  order(962, 'confirmed', 85566, '2025-12-18T03:07:12'),
  order(927, 'confirmed', 116852, '2025-12-05T08:31:12'),
  order(902, 'confirmed', 13328, '2025-11-26T05:31:12'),
  order(899, 'confirmed', 47740, '2025-11-25T03:14:24'),
  order(894, 'confirmed', 21433, '2025-11-23T07:26:24'),
]
const cancelled = [
  order(917, 'cancelled', 16538, '2025-12-01T16:55:12'),
  order(753, 'cancelled', 11222, '2025-10-02T20:16:48'),
  order(647, 'cancelled', 5913, '2025-08-25T03:43:12'),
  order(575, 'cancelled', 39463, '2025-07-29T21:00:00'),
  order(437, 'cancelled', 18000, '2025-06-09T12:07:12'),
  order(364, 'cancelled', 29608, '2025-05-13T20:38:24'),
]
const line = (productId: number, quantity: number, price: number) => ({
  productId,
  quantity,
  price,
  product: { sku: `sku-${productId}`, name: `Product ${productId}` },
})

/** A new order: its id and its time are not known before. */
const placed = (total: number) => ({
  ...json(null, 201),
  body: (text: string) => {
    const { id, createdAt, ...rest } = JSON.parse(text)
    assert.deepEqual(rest, { customerId: 1, status: 'placed', total })
    assert.ok(Number.isInteger(id) && id > ORDERS, `id ${id}`)
    assert.ok(Math.abs(Date.now() - Date.parse(createdAt)) < 3_600_000, `createdAt ${createdAt}`)
  },
})

export async function databaseRequests(): Promise<ContractRequest[]> {
  const first = await bearer(1)
  const second = await bearer(2)
  const requests: Array<Omit<ContractRequest, 'topic' | 'groups' | 'database'>> = [
    {
      name: 'row',
      request: { path: '/products/17' },
      answer: { ...json({ id: 17, sku: 'sku-17', name: 'Product 17', price: 5750 }), statements: 1 },
    },
    {
      name: 'page',
      request: {
        path: '/orders?limit=3&status=cancelled&since=2025-03-01&until=2025-10-01&cursor=647',
        headers: first,
      },
      answer: { ...json({ items: cancelled.slice(3), nextCursor: '364' }), statements: 1 },
    },
    {
      name: 'order',
      request: { path: '/orders/20', headers: first },
      answer: {
        ...json({
          ...order(20, 'cancelled', 109038, '2025-01-08T07:12:00'),
          customer: { name: 'Customer 1', email: 'customer1@example.com' },
          lines: [
            line(66, 3, 4443),
            line(141, 4, 9337),
            line(841, 2, 2971),
            line(916, 3, 9588),
            line(991, 3, 7885),
          ],
        }),
        statements: 1,
      },
    },
    {
      name: 'five-queries',
      request: { path: '/overview', headers: first },
      answer: {
        ...json({
          account: { id: 1, name: 'Customer 1', email: 'customer1@example.com' },
          shipped,
          confirmed,
          cancelled: cancelled.slice(0, 5),
          lines: [
            { productId: 618, quantity: 3, price: 8564 },
            { productId: 802, quantity: 1, price: 6099 },
          ],
        }),
        statements: 5,
      },
    },
    {
      name: 'insert',
      writes: true,
      request: post('/baskets', '{"total":1250}', first),
      answer: { ...placed(1250), statements: 1 },
    },
    {
      name: 'transaction',
      writes: true,
      request: post(
        '/orders',
        '{"lines":[{"productId":17,"quantity":2},{"productId":3,"quantity":1}]}',
        first,
      ),
      // begin, the prices, three inserts, commit
      answer: { ...placed(2 * 5750 + 9431), statements: 6 },
    },

    // Only checked.
    {
      name: 'the first page, without filters',
      checkOnly: true,
      request: { path: '/orders?limit=3', headers: first },
      answer: json({ items: shipped.slice(0, 3), nextCursor: '991' }),
    },
    {
      name: 'the last page',
      checkOnly: true,
      request: { path: '/orders?status=cancelled&since=2025-10-01', headers: first },
      answer: json({ items: cancelled.slice(0, 2), nextCursor: null }),
    },
    {
      name: 'a row that is not there',
      checkOnly: true,
      request: { path: '/products/5000' },
      answer: refused(404, 'There is no product 5000'),
    },
    {
      name: 'the order of somebody else',
      checkOnly: true,
      request: { path: '/orders/20', headers: second },
      answer: refused(404, 'There is no order 20'),
    },
    {
      name: 'an order without a token',
      checkOnly: true,
      request: { path: '/orders/20' },
      answer: unauthorized,
    },
    {
      name: 'a product twice in an order',
      checkOnly: true,
      request: post(
        '/orders',
        '{"lines":[{"productId":17,"quantity":2},{"productId":17,"quantity":1}]}',
        first,
      ),
      answer: refused(400, 'Request validation failed', [
        { in: 'body', path: 'lines', message: 'A product may be in an order once' },
      ]),
    },
    {
      name: 'an order for a product that is not there',
      checkOnly: true,
      writes: true,
      request: post('/orders', '{"lines":[{"productId":5000,"quantity":1}]}', first),
      answer: { ...refused(400, 'There is no product 5000'), statements: 3 }, // begin, the prices, rollback
    },
  ]
  return requests.map((request) => ({ ...request, topic: 'database', groups: equal, database: true }))
}

/** What the requests above have left in the tables, once each. */
export async function checkWritten(url: string): Promise<void> {
  const client = new pg.Client(url)
  await client.connect()
  try {
    const { rows } = await client.query(
      `select total, (select json_agg(json_build_array(product_id, quantity, price) order by product_id)
         from order_lines where order_id = o.id) as lines,
         (select count(*)::int from outbox_messages where payload::json->>'orderId' = o.id::text) as messages
       from orders o where id > $1 order by id`,
      [ORDERS],
    )
    assert.deepEqual(rows, [
      { total: 1250, lines: null, messages: 0 },
      {
        total: 20931,
        lines: [
          [3, 1, 9431],
          [17, 2, 5750],
        ],
        messages: 1,
      },
    ])
  } finally {
    await client.end()
  }
}

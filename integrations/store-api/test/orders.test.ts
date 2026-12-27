import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { carts as cartTable, payments, products, variants, vouchers } from '../src/schema.js'
import { address, issues, refusal, type Store, startStore } from './setup.js'

let store: Store
let category: string
let ada: string
beforeAll(async () => {
  store = await startStore()
  category = (await store.aCategory()).id
  await store.db.insert(vouchers).values([
    { code: 'TEN', percent: 10 },
    { code: 'FIVE', amount: 500 },
    { code: 'ONCE', amount: 100, usesLeft: 1 },
    { code: 'GONE', amount: 100, usesLeft: 0 },
  ])
})
afterAll(() => store.app.close())
beforeEach(async () => {
  ada = await store.aCustomer()
})

const stockOf = async (id: string) =>
  (await store.db.select().from(variants).where(eq(variants.id, id)))[0]!.stock
const setStock = (id: string, stock: number) =>
  store.db.update(variants).set({ stock }).where(eq(variants.id, id))
const aVariant = async (price = 1000, stock = 5) =>
  (await store.aProduct(category, [[price, stock]])).variants[0]!
const order = (userId: string, expectedTotal: number, paymentToken = 'pays') =>
  store.checkout.checkout(userId, { address, expectedTotal, paymentToken })
/** An order of one product that waits for its payment. */
async function anOrder(paymentToken = 'refused') {
  const variant = await aVariant()
  await store.carts.add({ userId: ada }, variant.id, 2)
  return { variant, ...(await order(ada, 2000, paymentToken)) }
}

test('a cart without a sign-in belongs to its token', async () => {
  const variant = await aVariant()
  expect(await store.carts.find({})).toBeUndefined()
  const { cart, token } = await store.carts.add({}, variant.id, 2)
  expect(cart).toMatchObject({
    itemCount: 2,
    subtotal: 2000,
    total: 2000,
    lines: [{ quantity: 2, problem: null }],
  })
  const again = await store.carts.add({ token }, variant.id, 1)
  expect(again.token).toBeUndefined()
  expect(again.cart).toMatchObject({ itemCount: 3, lines: [{ quantity: 3 }] })
  expect(await store.carts.find({ token: 'another' })).toBeUndefined()
  // A token that nothing has is not taken over.
  const other = await store.carts.add({ token: 'chosen' }, variant.id, 1)
  expect(other.token).not.toBe('chosen')
  expect((await store.db.select().from(cartTable)).map(({ tokenHash }) => tokenHash)).not.toContain(token)
  // A line of another cart is not found.
  const change = store.carts.change({ token: other.token }, [{ lineId: cart.lines[0]!.id, quantity: 0 }])
  expect(await refusal(change)).toEqual([404, undefined])
})

test('what cannot be added', async () => {
  const variant = await aVariant(1000, 2)
  const add = (id: string, quantity: number) => store.carts.add({ userId: ada }, id, quantity)
  expect(await refusal(add('1', 1))).toEqual([404, undefined])
  expect(await issues(add(variant.id, 0))).toEqual(['quantity'])
  await add(variant.id, 2)
  expect(await refusal(add(variant.id, 1))).toEqual([409, 'SOLD_OUT'])
  const many = await store.aProduct(
    category,
    Array.from({ length: 29 }, () => [1, 1]),
  )
  for (const { id } of many.variants.slice(0, 28)) await add(id, 1)
  expect(await refusal(add(many.variants[28]!.id, 1))).toEqual([409, 'CART_FULL'])
})

test('changes of a cart are made together or not at all, and a line shows its problem', async () => {
  const [one, two] = [await aVariant(1000, 5), await aVariant(700, 5)]
  const owner = { userId: ada }
  await store.carts.add(owner, one.id, 1)
  const { cart } = await store.carts.add(owner, two.id, 1)
  const [a, b] = cart.lines.map(({ id }) => id) as [string, string]
  const change = (...changes: [string, number][]) =>
    store.carts.change(
      owner,
      changes.map(([lineId, quantity]) => ({ lineId, quantity })),
    )
  expect(await refusal(change([a, 3], ['nothing', 1]))).toEqual([404, undefined])
  expect(await issues(change([a, 3], [b, -1]))).toEqual(['changes.1.quantity'])
  expect((await store.carts.find(owner))?.itemCount).toBe(2)
  expect(await change([a, 6], [b, 0])).toMatchObject({ total: 6000, lines: [{ problem: 'NOT_ENOUGH' }] })
  await setStock(one.id, 0)
  expect(await store.carts.find(owner)).toMatchObject({ lines: [{ problem: 'SOLD_OUT' }] })
  expect(await change([a, 0])).toEqual({ lines: [], itemCount: 0, subtotal: 0, total: 0 })
})

test('a voucher is a line of the cart', async () => {
  const owner = { userId: ada }
  expect(await refusal(store.carts.applyVoucher(owner, 'TEN'))).toEqual([409, 'CART_EMPTY'])
  await store.carts.add(owner, (await aVariant(333)).id, 1)
  expect(await refusal(store.carts.applyVoucher(owner, 'NONE'))).toEqual([404, 'NO_SUCH_VOUCHER'])
  expect(await refusal(store.carts.applyVoucher(owner, 'GONE'))).toEqual([409, 'VOUCHER_USED'])
  const cart = await store.carts.applyVoucher(owner, ' ten ')
  expect(cart).toMatchObject({
    subtotal: 333,
    total: 300,
    lines: [{}, { code: 'TEN', label: '10% off', total: -33 }],
  })
  // Another one takes its place, and it is never more than the products cost.
  const other = await store.carts.applyVoucher(owner, 'FIVE')
  expect(other).toMatchObject({ total: 0, lines: [{}, { label: '5.00 EUR off', total: -333 }] })
  const lineId = other.lines[1]!.id
  expect(await issues(store.carts.change(owner, [{ lineId, quantity: 2 }]))).toEqual(['changes.0.quantity'])
  expect((await store.carts.change(owner, [{ lineId, quantity: 0 }])).lines).toHaveLength(1)
})

test('the cart of the cookie is joined to the cart of the account', async () => {
  const [one, two, three] = [await aVariant(1000, 5), await aVariant(500, 5), await aVariant(100, 1)]
  await store.carts.add({ userId: ada }, one.id, 3)
  const { token } = await store.carts.add({}, one.id, 4)
  await store.carts.add({ token }, two.id, 1)
  await store.carts.add({ token }, three.id, 1)
  await store.carts.applyVoucher({ token }, 'TEN')
  await setStock(three.id, 0)

  const cart = await store.carts.join(ada, token)
  // 3 + 4 are more than the 5 in stock. What has run out comes along, and says so.
  expect(cart?.lines).toMatchObject([
    { quantity: 5, problem: null },
    { quantity: 1 },
    { quantity: 1, problem: 'SOLD_OUT' },
    { code: 'TEN' },
  ])
  expect(await store.carts.find({ token })).toBeUndefined()
  expect(await store.carts.join(ada, token)).toEqual(cart)

  // The account's own voucher stays, and an account without a cart gets one.
  const ben = await store.aCustomer()
  expect(await store.carts.join(ben, undefined)).toBeUndefined()
  const guest = await store.carts.add({}, two.id, 2)
  expect(await store.carts.join(ben, guest.token)).toMatchObject({ itemCount: 2 })
  await store.carts.applyVoucher({ userId: ben }, 'FIVE')
  const second = await store.carts.add({}, two.id, 1)
  await store.carts.applyVoucher({ token: second.token }, 'TEN')
  expect((await store.carts.join(ben, second.token))?.lines.at(-1)).toMatchObject({ code: 'FIVE' })
})

test('a checkout makes an order, takes the stock and empties the cart', async () => {
  const [one, two] = [await aVariant(1000, 5), await aVariant(500, 5)]
  await store.carts.add({ userId: ada }, one.id, 2)
  await store.carts.add({ userId: ada }, two.id, 1)
  await store.carts.applyVoucher({ userId: ada }, 'TEN')
  const { order: placed, payment } = await order(ada, 2250)
  expect(placed).toMatchObject({
    status: 'PENDING',
    discount: -250,
    total: 2250,
    history: [{ status: 'PENDING' }],
    items: [
      { quantity: 2, unitPrice: 1000, total: 2000 },
      { quantity: 1, unitPrice: 500, total: 500 },
    ],
    address: { ...address, extra: null },
    customer: { id: ada },
  })
  expect(payment).toMatchObject({ status: 'OPEN', amount: 2250 })
  expect(await stockOf(one.id)).toBe(3)
  expect(await store.carts.find({ userId: ada })).toMatchObject({ lines: [] })
  expect(await store.account.lastAddress(ada)).toMatchObject(address)
  expect(await refusal(order(ada, 0))).toEqual([409, 'CART_EMPTY'])

  await store.provider.finish()
  const paid = await store.orders.get(placed.id, ada)
  expect(paid).toMatchObject({ status: 'PAID', payment: { status: 'SUCCEEDED' } })
  expect(paid.history.map(({ status }) => status)).toEqual(['PENDING', 'PAID'])
  // The price of the day of the order stays.
  await store.db.update(variants).set({ price: 1 }).where(eq(variants.id, one.id))
  expect((await store.orders.get(placed.id)).items[0]).toMatchObject({ unitPrice: 1000 })
})

test('the order stays when the payment is refused, and can be paid again', async () => {
  const { order: placed, payment, paymentError, variant } = await anOrder('refused')
  expect(payment).toBeNull()
  expect(await refusal(Promise.reject(paymentError))).toEqual([422, 'PAYMENT_REFUSED'])
  expect(placed).toMatchObject({ status: 'PENDING', payment: null })
  expect(await stockOf(variant.id)).toBe(3)
  expect(await refusal(store.orders.pay(placed.id, ada, 'refused'))).toEqual([422, 'PAYMENT_REFUSED'])

  expect(await store.orders.pay(placed.id, ada, 'fails')).toMatchObject({ payment: { status: 'OPEN' } })
  // Not two at once, and not cancelled while one is under way.
  expect(await refusal(store.orders.pay(placed.id, ada, 'pays'))).toEqual([409, 'WRONG_STATE'])
  expect(await refusal(store.orders.cancel(placed.id, ada))).toEqual([409, 'WRONG_STATE'])
  await store.provider.finish()
  expect(await store.orders.get(placed.id)).toMatchObject({
    status: 'PENDING',
    payment: { status: 'FAILED' },
  })

  await store.orders.pay(placed.id, ada, 'pays')
  await store.provider.finish()
  expect(await store.orders.get(placed.id)).toMatchObject({
    status: 'PAID',
    payment: { status: 'SUCCEEDED' },
  })
  expect(await refusal(store.orders.pay(placed.id, ada, 'pays'))).toEqual([409, 'WRONG_STATE'])
  expect(await refusal(store.orders.cancel(placed.id, ada))).toEqual([409, 'WRONG_STATE'])
})

test('a provider that does not answer leaves the payment open, for a while', async () => {
  const { order: placed, paymentError } = await anOrder('breaks')
  expect(paymentError).toMatchObject({ message: 'No answer from the provider' })
  expect(placed.payment).toMatchObject({ status: 'OPEN' })
  await store.db
    .update(payments)
    .set({ createdAt: sql`now() - interval '1 hour'` })
    .where(eq(payments.orderId, placed.id))
  expect(await store.orders.pay(placed.id, ada, 'pays')).toMatchObject({ payment: { status: 'OPEN' } })
  await store.provider.finish()
  expect(await store.orders.get(placed.id)).toMatchObject({ status: 'PAID' })
})

test('nothing is ordered when the total has changed', async () => {
  const variant = await aVariant(1000, 5)
  await store.carts.add({ userId: ada }, variant.id, 2)
  await store.db.update(variants).set({ price: 1100 }).where(eq(variants.id, variant.id))
  expect(await refusal(order(ada, 2000))).toEqual([409, 'TOTAL_CHANGED'])
  expect(await stockOf(variant.id)).toBe(5)
  expect((await store.orders.ofCustomer(ada, { first: 10 })).items).toEqual([])
  expect(await store.carts.find({ userId: ada })).toMatchObject({ total: 2200, itemCount: 2 })
  expect(await store.account.lastAddress(ada)).toBeUndefined()
})

test('the last piece goes to one of two checkouts', async () => {
  const ben = await store.aCustomer()
  const [last, plenty] = [await aVariant(1000, 1), await aVariant(100, 9)]
  for (const userId of [ada, ben]) {
    await store.carts.add({ userId }, plenty.id, 1)
    await store.carts.add({ userId }, last.id, 1)
  }
  const both = await Promise.all([refusal(order(ada, 1100)), refusal(order(ben, 1100))])
  expect(both).toContainEqual('no error')
  expect(both).toContainEqual([409, 'SOLD_OUT'])
  expect(await stockOf(last.id)).toBe(0)
  // The other product of the order that failed was put back.
  expect(await stockOf(plenty.id)).toBe(8)
})

test('a voucher that others have used up changes the total, and a cancelled order gives it back', async () => {
  const ben = await store.aCustomer()
  const variant = await aVariant(1000, 9)
  for (const userId of [ada, ben]) {
    await store.carts.add({ userId }, variant.id, 1)
    await store.carts.applyVoucher({ userId }, 'ONCE')
  }
  const { order: placed } = await order(ada, 900, 'refused')
  expect(await refusal(order(ben, 900))).toEqual([409, 'TOTAL_CHANGED'])
  expect(await store.carts.find({ userId: ben })).toMatchObject({ total: 1000, lines: [{ kind: 'product' }] })
  await store.orders.cancel(placed.id, ada)
  expect(await store.carts.find({ userId: ben })).toMatchObject({ total: 900 })
  expect(await stockOf(variant.id)).toBe(9)
})

test('a product that is not published any more cannot be ordered', async () => {
  const product = await store.aProduct(category)
  await store.carts.add({ userId: ada }, product.variants[0]!.id, 1)
  await store.db.update(products).set({ published: false }).where(eq(products.id, product.id))
  expect(await store.carts.find({ userId: ada })).toMatchObject({ lines: [{ problem: 'SOLD_OUT' }] })
  expect(await refusal(order(ada, 1000))).toEqual([409, 'SOLD_OUT'])
})

test('the form of the checkout says what is wrong, by the path from the argument', async () => {
  const input = {
    address: { ...address, postcode: ' ', country: 'Bulgaria' },
    expectedTotal: 0,
    paymentToken: 'pays',
  }
  expect(await issues(store.checkout.checkout(ada, input))).toEqual([
    'input.address.postcode',
    'input.address.country',
  ])
})

test('an order is shipped when it is paid, and belongs to its customer', async () => {
  const { order: placed } = await anOrder('pays')
  expect(await refusal(store.orders.ship(placed.id))).toEqual([409, 'WRONG_STATE'])
  await store.provider.finish()
  expect(await store.orders.ship(placed.id)).toMatchObject({ status: 'SHIPPED' })
  expect(await refusal(store.orders.ship(placed.id))).toEqual([409, 'WRONG_STATE'])
  const ben = await store.aCustomer()
  expect(await store.orders.find(placed.id, ben)).toBeUndefined()
  expect(await refusal(store.orders.cancel(placed.id, ben))).toEqual([404, undefined])
  expect(await refusal(store.orders.pay('1', ada, 'pays'))).toEqual([404, undefined])
})

test('orders by cursor: the newest first for a customer, the oldest first for an admin', async () => {
  const ids: string[] = []
  for (const token of ['refused', 'pays', 'refused']) ids.push((await anOrder(token)).order.id)
  await store.provider.finish()
  const one = await store.orders.ofCustomer(ada, { first: 2 })
  expect(one.items.map(({ id }) => id)).toEqual([ids[2], ids[1]])
  const two = await store.orders.ofCustomer(ada, { first: 2, after: one.next })
  expect(two).toMatchObject({ items: [{ id: ids[0] }], next: null })
  expect(await one.total()).toBe(3)
  expect((await store.orders.ofCustomer(ada, { first: 9, status: ['PAID'] })).items).toMatchObject([
    { id: ids[1] },
  ])
  expect((await store.orders.ofCustomer(ada, { first: 9, status: [] })).items).toEqual([])
  // The same rows, and another order.
  expect(await refusal(store.orders.all({ first: 2, after: one.next }))).toEqual([400, undefined])
  const all = (await store.orders.all({ first: 100 })).items.map(({ id }) => id)
  expect(all.filter((id) => ids.includes(id))).toEqual(ids)
  expect(await (await store.orders.all({ first: 0 })).total()).toBe(all.length)
})

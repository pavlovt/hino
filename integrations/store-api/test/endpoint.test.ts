// The endpoint itself: cookies, guards, errors, limits and scalars.
import { graphqlFields } from 'hinojs/graphql'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { limits } from '../src/list-sizes.js'
import { Seed, seedAccounts } from '../src/seed.js'
import { Client, operation, signedIn } from './client.js'
import { address, type Store, startStore, url } from './setup.js'

let store: Store
let ada: Client
let admin: Client
beforeAll(async () => {
  store = await startStore([Seed])
  await store.app.get(Seed).run()
  ada = await signedIn(store.app, seedAccounts.customer)
  admin = await signedIn(store.app, seedAccounts.admin)
})
afterAll(() => store.app.close())

let n = 0
/** A product of its own for a test, and somebody without an account. */
const shop = async (sold?: [price: number, stock: number][]) => {
  const product = await store.aProduct((await store.aCategory()).id, sold)
  return { product, variantId: product.variants[0]!.id, guest: new Client(store.app) }
}
const newAccount = () => ({
  name: 'Eva',
  email: `eva-${++n}@example.com`,
  password: 'correct horse battery',
})
const refusals = ({ errors }: { errors?: { path?: unknown; extensions: Record<string, unknown> }[] }) =>
  errors?.map(({ path, extensions: { code, reason } }) => ({ path, code, ...(reason ? { reason } : {}) }))

describe('the account and the cart', () => {
  test('a sign-up signs in, a sign-out ends it, and a wrong password says so', async () => {
    const { guest } = await shop()
    const input = newAccount()
    expect((await guest.ask('{ viewer { name } }')).data).toEqual({ viewer: null })
    const up = await guest.run('SignUp', { input })
    expect(up.data.signUp.viewer).toMatchObject({ name: 'Eva' })
    expect(guest.sent.join()).toMatch(/session_token=.*HttpOnly/)
    expect((await guest.ask('{ viewer { email role } }')).data.viewer).toEqual({
      email: input.email,
      role: 'CUSTOMER',
    })
    expect((await guest.run('SignOut')).data).toEqual({ signOut: true })
    expect((await guest.ask('{ viewer { name } }')).data).toEqual({ viewer: null })
    expect(refusals(await guest.run('SignIn', { ...input, password: 'wrong password' }))).toEqual([
      { path: ['signIn'], code: 'UNAUTHENTICATED', reason: 'WRONG_PASSWORD' },
    ])
    expect(refusals(await guest.run('SignUp', { input }))).toEqual([
      { path: ['signUp'], code: 'CONFLICT', reason: 'EMAIL_TAKEN' },
    ])
    const wrong = await guest.run('SignUp', { input: { ...input, email: 'x' } })
    expect(wrong.errors![0]!.extensions).toMatchObject({
      code: 'UNPROCESSABLE',
      issues: [{ path: 'input.email', message: 'Enter an email address' }],
    })
  })

  test('the cart of a cookie is joined at the sign-in, and its cookie is removed', async () => {
    const { guest, variantId } = await shop()
    const input = newAccount()
    await new Client(store.app).run('SignUp', { input })
    expect((await guest.ask('{ cart { itemCount } }')).data).toEqual({ cart: null })
    await guest.run('AddToCart', { variantId, quantity: 2 })
    expect(guest.sent).toEqual([
      expect.stringMatching(/^cart=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/),
    ])
    const old = guest.cookies.get('cart')!
    expect((await guest.ask('{ cart { itemCount } }')).data.cart).toEqual({ itemCount: 2 })

    const { data } = await guest.run('SignIn', input)
    expect(data.signIn.cart).toMatchObject({ itemCount: 2 })
    expect(guest.cookies.has('cart')).toBe(false)
    expect((await guest.ask('{ cart { itemCount } }')).data.cart).toEqual({ itemCount: 2 })
    const thief = new Client(store.app)
    thief.cookies.set('cart', old)
    expect((await thief.ask('{ cart { itemCount } }')).data).toEqual({ cart: null })
  })

  test('two mutations of one operation see the cart and the account of each other', async () => {
    const { guest, product } = await shop([
      [1000, 5],
      [2000, 5],
    ])
    const input = newAccount()
    const { data, errors } = await guest.ask(
      `mutation($a: ID!, $b: ID!, $input: SignUpInput!) {
        one: addToCart(variantId: $a) { itemCount }
        two: addToCart(variantId: $b) { itemCount }
        signUp(input: $input) { cart { itemCount } }
        three: addToCart(variantId: $a) { itemCount }
      }`,
      { a: product.variants[0]!.id, b: product.variants[1]!.id, input },
    )
    expect(errors).toBeUndefined()
    expect(data).toEqual({
      one: { itemCount: 1 },
      two: { itemCount: 2 },
      signUp: { cart: { itemCount: 2 } },
      three: { itemCount: 3 },
    })
    expect((await guest.ask('{ cart { itemCount } }')).data.cart).toEqual({ itemCount: 3 })
  })

  test('a page of another site cannot use the cookies', async () => {
    const answer = await ada.post('mutation { signOut }', {}, { headers: { origin: 'https://evil.example' } })
    expect(answer.status).toBe(403)
    const own = await ada.post('{ currency }', {}, { headers: { origin: url } })
    expect(own.status).toBe(200)
  })
})

describe('the checkout', () => {
  const buyer = async () => {
    const { guest, variantId, product } = await shop([[1500, 9]])
    await guest.run('SignUp', { input: newAccount() })
    await guest.run('AddToCart', { variantId, quantity: 2 })
    return { buyer: guest, product }
  }

  test('a payment that is refused is the error of its field, and the order is answered', async () => {
    const { buyer: client } = await buyer()
    const input = { address, expectedTotal: 3000, paymentToken: 'refused' }
    const answer = await client.run('Checkout', { input })
    expect(answer.status).toBe(200)
    expect(answer.data.checkout).toMatchObject({ order: { status: 'PENDING', total: 3000 }, payment: null })
    expect(refusals(answer)).toEqual([
      { path: ['checkout', 'payment'], code: 'UNPROCESSABLE', reason: 'PAYMENT_REFUSED' },
    ])
    const { id } = answer.data.checkout.order
    expect((await client.run('PayOrder', { id, paymentToken: 'pays' })).data.payOrder).toMatchObject({ id })
    await store.provider.finish()
    expect((await client.run('OrderDetails', { id })).data.viewer.order).toMatchObject({ status: 'PAID' })
    // The mail is sent after the answer, by the queue.
    await vi.waitFor(() => expect(store.mails.sent.map(({ text }) => text).join()).toContain(id))
    // It is the order of this customer only.
    expect(refusals(await ada.run('OrderDetails', { id }))).toEqual([
      { path: ['viewer', 'order'], code: 'NOT_FOUND' },
    ])
  })

  test('nothing is ordered when the total has changed', async () => {
    const { buyer: client, product } = await buyer()
    const variants = [{ id: product.variants[0]!.id, sku: product.variants[0]!.sku, price: 1600 }]
    await admin.ask(
      'mutation($id: ID!, $variants: [VariantInput!]!) { saveVariants(productId: $id, variants: $variants) { id } }',
      { id: product.id, variants },
    )
    const input = { address, expectedTotal: 3000, paymentToken: 'pays' }
    const answer = await client.run('Checkout', { input })
    expect(answer.data).toEqual({ checkout: null })
    expect(refusals(answer)).toEqual([{ path: ['checkout'], code: 'CONFLICT', reason: 'TOTAL_CHANGED' }])
    const { data } = await client.ask('{ cart { total } viewer { orders { total } } }')
    expect(data).toEqual({ cart: { total: 3200 }, viewer: { orders: { total: 0 } } })
  })

  test('it needs an account', async () => {
    const input = { address, expectedTotal: 0, paymentToken: 'pays' }
    expect(refusals(await new Client(store.app).run('Checkout', { input }))).toEqual([
      { path: ['checkout'], code: 'UNAUTHENTICATED' },
    ])
  })
})

describe('the admin', () => {
  test('every field of the three root types is open on purpose, or guarded', () => {
    const fields = graphqlFields(store.app)
    const names = (open: boolean) =>
      fields
        .filter(({ type }) => ['Query', 'Mutation', 'Subscription'].includes(type))
        .filter((field) => field.public === open)
        .map(({ type, name }) => `${type}.${name}`)
        .sort()
    expect(names(true)).toEqual([
      'Mutation.addToCart',
      'Mutation.applyVoucher',
      'Mutation.changeCart',
      'Mutation.signIn',
      'Mutation.signOut',
      'Mutation.signUp',
      'Query.cart',
      'Query.categories',
      'Query.category',
      'Query.currency',
      'Query.product',
      'Query.products',
      'Query.suggestions',
      'Query.viewer',
      'Subscription.stockChanged',
    ])
    expect(names(false)).toEqual([
      'Mutation.addReview',
      'Mutation.cancelOrder',
      'Mutation.changeStock',
      'Mutation.checkout',
      'Mutation.createProduct',
      'Mutation.payOrder',
      'Mutation.removePhoto',
      'Mutation.saveVariants',
      'Mutation.shipOrder',
      'Mutation.updateProduct',
      'Query.admin',
    ])
  })

  test('a customer and a guest are refused at what an admin reads, and nothing else is', async () => {
    const query = '{ currency admin { products { total } } }'
    for (const [client, code] of [
      [ada, 'FORBIDDEN'],
      [new Client(store.app), 'UNAUTHENTICATED'],
    ] as const) {
      const answer = await client.ask(query)
      expect(answer.data).toEqual({ currency: 'EUR', admin: null })
      expect(refusals(answer)).toEqual([{ path: ['admin'], code }])
    }
  })

  const none = '00000000-0000-4000-8000-000000000000'
  test.each([
    [`createProduct(input: { name: "A", slug: "a", categoryId: "${none}", variants: [] }) { id }`],
    [`updateProduct(id: "${none}", changes: { name: "A" }) { id }`],
    [`saveVariants(productId: "${none}", variants: []) { id }`],
    [`removePhoto(id: "${none}") { id }`],
    [`changeStock(changes: [{ variantId: "${none}", by: 1 }]) { id }`],
    [`shipOrder(id: "${none}") { id }`],
  ])('a customer is refused at %s', async (field) => {
    const answer = await ada.ask(`mutation { ${field} }`)
    expect(refusals(answer)).toEqual([{ path: [field.split('(')[0]], code: 'FORBIDDEN' }])
    // It is the role that stops it: an admin gets as far as the service.
    expect(refusals(await admin.ask(`mutation { ${field} }`))![0]!.code).toMatch(/NOT_FOUND|UNPROCESSABLE/)
  })

  test('the price of the supplier is refused to a customer, and the rest of the product is answered', async () => {
    const query = '{ product(slug: "linen-shirt") { name variants { sku supplierPrice } } }'
    const answer = await ada.ask(query)
    expect(answer.data.product.name).toBe('Linen shirt')
    expect(answer.data.product.variants.length).toBeGreaterThan(1)
    expect(answer.data.product.variants[0]).toEqual({ sku: 'S001-1', supplierPrice: null })
    expect(refusals(answer)![0]).toEqual({
      path: ['product', 'variants', 0, 'supplierPrice'],
      code: 'FORBIDDEN',
    })
    const allowed = await admin.ask(query)
    expect(allowed.errors).toBeUndefined()
    expect(allowed.data.product.variants[0].supplierPrice).toBeGreaterThan(0)
  })
})

describe('the limits', () => {
  const deep = '{ viewer { orders(first: 1) { items { items { product { photo { url } } } } } } }'
  const wide = '{ a: currency b: currency c: currency d: currency e: currency }'
  test.each([
    ['depth', deep, 'TOO_DEEP'],
    ['root fields', wide, 'TOO_MANY_FIELDS'],
    ['cost', '{ products(first: 48) { items { id reviews(first: 20) { items { id text } } } } }', 'COST'],
    ['one list', '{ products(first: 49) { items { id } } }', 'ARGUMENT_TOO_LARGE'],
    ['the schema', '{ __schema { types { name } } }', 'INTROSPECTION'],
  ])('%s', async (_name, query, code) => {
    const answer = await admin.ask(query)
    expect([answer.status, answer.data]).toEqual([422, undefined])
    expect(new Set(refusals(answer)!.map((error) => error.code))).toEqual(new Set([code]))
  })

  test('the largest that are allowed', async () => {
    expect((await admin.ask(wide.replace(' e: currency', ''))).status).toBe(200)
    expect((await admin.ask(deep.replace('photo { url }', 'name'))).status).toBe(200)
    expect(limits).toEqual({ maxDepth: 6, maxRootFields: 4, cost: 1800 })
  })

  test('the schema and GraphiQL are open in development only', async () => {
    expect((await store.app.request('/api/graphiql')).status).toBe(404)
    const open = await startStore([], { DEVELOPMENT: 'true' })
    try {
      const page = await open.app.request('/api/graphiql')
      expect([page.status, page.headers.get('content-type')]).toEqual([
        200,
        expect.stringContaining('text/html'),
      ])
      const { getIntrospectionQuery } = await import('graphql')
      const { status, data } = await new Client(open.app).ask(getIntrospectionQuery())
      expect(status).toBe(200)
      expect(data.__schema.queryType.name).toBe('Query')
    } finally {
      await open.app.close()
    }
  })
})

describe('the scalars', () => {
  test.each([['12.5'], ['"1290"'], ['true'], ['99999999999']])('Money as %s is refused', async (value) => {
    const inQuery = await ada.ask(`{ products(filter: { minPrice: ${value} }) { total } }`)
    expect([inQuery.status, inQuery.data]).toEqual([422, undefined])
    const asVariable = await ada.run('Catalogue', {
      inCategory: false,
      filter: { minPrice: JSON.parse(value) },
    })
    expect([asVariable.status, asVariable.data]).toEqual([422, undefined])
    expect(asVariable.errors![0]!.message).toContain('Money')
  })

  test('a DateTime is text in UTC', async () => {
    const { data } = await ada.run('ProductReviews', { slug: 'linen-shirt', first: 1 })
    expect(data.product.reviews.items[0].createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
  })
})

test('what a mistake of the client looks like', async () => {
  const wrongCursor = await ada.run('ProductReviews', samplesOf('cursor'))
  expect(refusals(wrongCursor)).toEqual([{ path: ['product', 'reviews'], code: 'BAD_REQUEST' }])
  expect((await ada.ask(operation('Home').replace('newest:', 'newest: colour'))).status).toBe(422)
})
const samplesOf = (after: string) => ({ slug: 'linen-shirt', after })

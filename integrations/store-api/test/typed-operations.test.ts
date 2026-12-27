// Each operation twice: as the text in `operations/`, and as the object in the package `store`. Both must give
// the same answer.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { type Call, refused, refusedBy } from '../../store/src/lib/gql.ts'
import * as typed from '../../store/src/lib/operations/index.ts'
import { samples } from '../scripts/samples.js'
import { seedAccounts } from '../src/seed.js'
import { type Client, operation, signedIn } from './client.js'
import { names, type SeededStore, seededStore } from './senders.js'
import { address } from './setup.js'

type Values = Record<string, any>
type Typed = (call: Call, variables: Values) => Promise<unknown>

// Two stores with the same rows, for the mutations: the text goes to one and the object to the other.
let store: SeededStore
let other: SeededStore
beforeAll(async () => {
  ;[store, other] = await Promise.all([seededStore(), seededStore()])
})
afterAll(() => Promise.all([store.app.close(), other.app.close()]))

const functionOf = (name: string) =>
  (typed as unknown as Record<string, Typed>)[name[0]!.toLowerCase() + name.slice(1)]!
const isMutation = (name: string) => /^mutation /m.test(operation(name))

/** Where the function has no flag of its own: it asks for the part when the value for it is there. */
const forTyped: Record<string, (variables: Values) => Values> = {
  Catalogue: ({ inCategory, category, ...rest }) => ({ ...rest, ...(inCategory && { category }) }),
  AdminProduct: ({ edit, id }) => (edit ? { id } : {}),
  SaveProduct: ({ withVariants, variants, ...rest }) => ({ ...rest, ...(withVariants && { variants }) }),
}

const callOf = (client: Client): Call => ({ fetch: (path, init) => client.request(String(path), init) })

/** What the object answers, in the shape of an answer to the text. The checkout is asked with `partial`. */
async function typedAnswer(client: Client, name: string, variables: Values) {
  const answer = (await functionOf(name)(callOf(client), forTyped[name]?.(variables) ?? variables)) as Values
  if (name === 'AdminProduct') {
    // The one operation that asks for more than its text: see TYPES.md of `store`.
    expect(answer.admin.__typename).toBe('Admin')
    delete answer.admin.__typename
  }
  return name === 'Checkout' ? answer : { data: answer, errors: [] }
}
async function textAnswer(client: Client, name: string, variables: Values) {
  const { data, errors = [] } = await client.run(name, variables)
  return { data, errors: errors as unknown[] }
}

/** Two stores differ in their ids and times. An id becomes its number in the answer, so equal ones stay equal. */
function comparable(answer: unknown): unknown {
  const ids = new Map<string, string>()
  const idOf = (value: string) => {
    if (!ids.has(value)) ids.set(value, `id ${ids.size + 1}`)
    return ids.get(value)!
  }
  const read = (value: unknown, key = ''): unknown => {
    if (Array.isArray(value)) return value.map((each) => read(each))
    if (typeof value === 'object' && value !== null) {
      // In the order of the names, since the object may ask in another order than the text.
      const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
      return Object.fromEntries(entries.map(([name, each]) => [name, read(each, name)]))
    }
    if (typeof value !== 'string') return value
    if (key === 'id') return idOf(value)
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value)) return 'a time'
    return value.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, idOf)
  }
  return read(answer)
}

test('each operation has a function, and each function is one', () => {
  const functions = Object.entries(typed).flatMap(([name, value]) =>
    typeof value === 'function' ? [name] : [],
  )
  expect(functions.map((name) => name[0]!.toUpperCase() + name.slice(1)).sort()).toEqual(
    [...names, 'StockChanged'].sort(),
  )
})

test.each(names)('%s says the same in both', async (name) => {
  const [who] = store.senders[name]!
  const variables = await store.variablesOf(name)
  const client = who()
  if (!isMutation(name)) {
    const first = await textAnswer(client, name, variables)
    expect(first.errors).toEqual([])
    expect(await typedAnswer(client, name, variables)).toStrictEqual(first)
    return
  }
  const [otherWho] = other.senders[name]!
  const second = await typedAnswer(otherWho(), name, await other.variablesOf(name))
  const first = await textAnswer(client, name, variables)
  expect(first.errors).toEqual([])
  expect(comparable(second)).toStrictEqual(comparable(first))
})

describe('the other ways of an operation', () => {
  // The operation SignOut has ended the first session of the admin.
  let admin: Client
  let otherAdmin: Client
  beforeAll(async () => {
    admin = await signedIn(store.app, seedAccounts.admin)
    otherAdmin = await signedIn(other.app, seedAccounts.admin)
  })

  test.each<[string, Values]>([
    ['Home', { perCategory: 1 }],
    ['Catalogue', { inCategory: false }],
    ['Catalogue', { inCategory: false, nextPage: true, first: 2, sort: 'RATING' }],
    ['Catalogue', { inCategory: true, category: 'shirts', nextPage: true }],
    ['Catalogue', { inCategory: true, category: 'nothing' }],
    ['Catalogue', { inCategory: false, filter: null, after: null }],
    ['Suggestions', { text: 's' }],
    ['ProductDetails', { slug: 'nothing' }],
    ['ProductReviews', { slug: 'linen-shirt' }],
    ['Layout', {}],
    ['CartDetails', {}],
    ['CheckoutDetails', {}],
    ['Orders', {}],
  ])('%s with %j', async (name, variables) => {
    const first = await textAnswer(store.guest, name, variables)
    expect(first.errors).toEqual([])
    expect(await typedAnswer(store.guest, name, variables)).toStrictEqual(first)
  })

  test.each<[string, Values]>([
    ['AdminProduct', { edit: false }],
    ['AdminProducts', {}],
    ['AdminOrders', {}],
    ['AdminOrders', { status: [], first: 1 }],
  ])('%s of the admin with %j', async (name, variables) => {
    const first = await textAnswer(admin, name, variables)
    expect(first.errors).toEqual([])
    expect(await typedAnswer(admin, name, variables)).toStrictEqual(first)
  })

  test('SaveProduct without the variants', async () => {
    const answers = []
    for (const [each, client, ask] of [
      [store, admin, textAnswer],
      [other, otherAdmin, typedAnswer],
    ] as const) {
      const { id } = await each.linen()
      const variables = { id, changes: { badge: 'Sale' }, withVariants: false }
      answers.push(comparable(await ask(client, 'SaveProduct', variables)))
    }
    expect(answers[1]).toStrictEqual(answers[0])
    expect(answers[0]).toMatchObject({ data: { product: { badge: 'Sale' } } })
  })

  test('Checkout with a payment that is refused: the order and the error', async () => {
    const answers = []
    for (const [each, ask] of [
      [store, textAnswer],
      [other, typedAnswer],
    ] as const) {
      await each.ada.run('AddToCart', { variantId: (await each.linen()).inStock.id })
      const { total } = (await each.ada.run('CartDetails')).data.cart
      const input = { address, expectedTotal: total, paymentToken: 'refused' }
      const { data, errors } = await ask(each.ada, 'Checkout', { input })
      // The place in the text of the query is another one.
      const told = (errors as Values[]).map(({ locations: _, ...error }) => error)
      answers.push(comparable({ data, errors: told }))
    }
    expect(answers[1]).toStrictEqual(answers[0])
    expect(answers[1]).toMatchObject({
      data: { checkout: { order: { status: 'PENDING' }, payment: null } },
      errors: [{ path: ['checkout', 'payment'], extensions: { reason: 'PAYMENT_REFUSED' } }],
    })
  })
})

test('StockChanged: the first event', async () => {
  const productId = (await store.linen()).id
  const stop = new AbortController()
  const response = await store.guest.post(
    operation('StockChanged'),
    { ...samples.StockChanged, productId },
    { headers: { accept: 'text/event-stream' }, signal: stop.signal },
  )
  let text = ''
  for await (const part of response.body!.pipeThrough(new TextDecoderStream())) {
    text += part
    if (/^data: .*\n\n/ms.test(text)) break
  }
  stop.abort()
  const first = JSON.parse(/^data: (.*)$/m.exec(text)![1]!)
  for await (const event of typed.stockChanged(callOf(store.guest), { productId })) {
    expect({ data: event }).toStrictEqual(first)
    expect(event.stockChanged?.length).toBeGreaterThan(0)
    break
  }
})

describe('what a page gets of an error', () => {
  const input = { address, expectedTotal: 1, paymentToken: 'pays' }

  test('what the store refused: the status, the reason and the issues', async () => {
    const wrong = { ...input, address: { ...address, country: 'Bulgaria' } }
    const { data, errors } = await typed.checkout(callOf(store.ada), { input: wrong })
    expect(data?.checkout).toBeNull()
    expect(refusedBy(errors)).toMatchObject({
      status: 422,
      refusal: { issues: [{ path: 'input.address.country' }] },
    })

    const thrown = await typed.adminOrders(callOf(store.ada)).catch((error: unknown) => error)
    expect(refused(thrown)).toMatchObject({ status: 403, refusal: { issues: [] } })
  })

  test('anything else is thrown again', async () => {
    const down: Call = { fetch: () => new Response('Bad gateway', { status: 502 }) }
    const thrown = await typed.layout(down).catch((error: unknown) => error)
    expect(thrown).toMatchObject({ name: 'ClientError', status: 502 })
    expect(() => refused(thrown)).toThrow(thrown as Error)
    expect(
      refusedBy([{ message: 'Internal error', extensions: { code: 'INTERNAL', status: 500 } }]),
    ).toBeUndefined()
  })
})

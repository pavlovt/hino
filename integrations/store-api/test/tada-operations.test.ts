// The two sets of operations of the package `store`: the queries as objects, and as text with gql.tada. Both must
// give the same answer. `typed-operations.test.ts` compares the objects with the text in `operations/`.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { refused } from '../../store/src/lib/gql.ts'
import * as objects from '../../store/src/lib/operations/index.ts'
import * as texts from '../../store/src/lib/operations-tada/index.ts'
import { seedAccounts } from '../src/seed.js'
import {
  answersOf,
  callOf,
  comparable,
  isMutation,
  objectAnswers,
  operationsOf,
  otherWays,
  otherWaysOfAdmin,
} from './answers.js'
import { type Client, signedIn } from './client.js'
import { names, type SeededStore, seededStore } from './senders.js'
import { address } from './setup.js'

// Without the `__typename` of `AdminProduct`, that only the object asks for. No other answer differs. An empty
// object, a line of the cart of which nothing is asked, is `{}` in both.
const ofObject = objectAnswers(objects)
const ofText = answersOf(texts)

// Two stores with the same rows, for the mutations: the object goes to one and the text to the other.
let store: SeededStore
let other: SeededStore
beforeAll(async () => {
  ;[store, other] = await Promise.all([seededStore(), seededStore()])
})
afterAll(() => Promise.all([store.app.close(), other.app.close()]))

test('both sets have the same functions', () => {
  expect(operationsOf(texts).sort()).toEqual(operationsOf(objects).sort())
  expect(operationsOf(texts)).toHaveLength(31)
})

test.each(names)('%s answers the same in both', async (name) => {
  const client = store.senders[name]![0]()
  const variables = await store.variablesOf(name)
  if (!isMutation(name)) {
    const first = await ofObject(client, name, variables)
    expect(await ofText(client, name, variables)).toStrictEqual(first)
    return
  }
  const second = await ofText(other.senders[name]![0](), name, await other.variablesOf(name))
  const first = await ofObject(client, name, variables)
  expect(first.errors).toEqual([])
  expect(comparable(second)).toStrictEqual(comparable(first))
})

test('StockChanged: the first event', async () => {
  const productId = (await store.linen()).id
  const events = []
  for (const set of [objects, texts]) {
    for await (const event of set.stockChanged(callOf(store.guest), { productId })) {
      events.push(event)
      break
    }
  }
  expect(events).toHaveLength(2)
  expect(events[0]!.stockChanged?.length).toBeGreaterThan(0)
  expect(events[1]).toStrictEqual(events[0])
})

describe('the other ways of an operation', () => {
  // The operation SignOut has ended the first session of the admin.
  let admin: Client
  let otherAdmin: Client
  beforeAll(async () => {
    admin = await signedIn(store.app, seedAccounts.admin)
    otherAdmin = await signedIn(other.app, seedAccounts.admin)
  })

  test.each(otherWays)('%s with %j', async (name, variables) => {
    const first = await ofObject(store.guest, name, variables)
    expect(await ofText(store.guest, name, variables)).toStrictEqual(first)
  })

  test.each(otherWaysOfAdmin)('%s of the admin with %j', async (name, variables) => {
    const first = await ofObject(admin, name, variables)
    expect(await ofText(admin, name, variables)).toStrictEqual(first)
  })

  test('SaveProduct without the variants', async () => {
    const variables = { changes: { badge: 'Sale' }, withVariants: false }
    const { id } = await store.linen()
    const first = await ofObject(admin, 'SaveProduct', { ...variables, id })
    const { id: otherId } = await other.linen()
    const second = await ofText(otherAdmin, 'SaveProduct', { ...variables, id: otherId })
    expect(first.data).toMatchObject({ product: { badge: 'Sale' } })
    expect(comparable(second)).toStrictEqual(comparable(first))
  })

  test('Checkout with a payment that is refused: the order and the error', async () => {
    const answers = []
    for (const [each, ask] of [
      [store, ofObject],
      [other, ofText],
    ] as const) {
      await each.ada.run('AddToCart', { variantId: (await each.linen()).inStock.id })
      const { total } = (await each.ada.run('CartDetails')).data.cart
      const input = { address, expectedTotal: total, paymentToken: 'refused' }
      const { data, errors } = await ask(each.ada, 'Checkout', { input })
      // The place in the text of the query is another one.
      const told = (errors as { locations?: unknown }[]).map(({ locations: _, ...error }) => error)
      answers.push(comparable({ data, errors: told }))
    }
    expect(answers[1]).toStrictEqual(answers[0])
    expect(answers[1]).toMatchObject({
      data: { checkout: { order: { status: 'PENDING' }, payment: null } },
      errors: [{ path: ['checkout', 'payment'], extensions: { reason: 'PAYMENT_REFUSED' } }],
    })
  })
})

test('what is refused has the same status and message', async () => {
  const found = []
  for (const set of [objects, texts]) {
    const thrown = await set.adminOrders(callOf(store.ada)).catch((error: unknown) => error)
    found.push(refused(thrown))
  }
  expect(found[0]).toMatchObject({ status: 403 })
  expect(found[1]).toStrictEqual(found[0])
})

test('null for a value with a default: gql.tada accepts it, and the server refuses it', async () => {
  const answer = texts.catalogue(callOf(store.guest), { filter: { inStock: null } })
  await expect(answer).rejects.toThrow(/inStock/)
})

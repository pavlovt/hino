// The functions of the package `store`, called by the name of the operation, and answers that can be compared.
import { expect } from 'vitest'
import type { Call } from '../../store/src/lib/gql.ts'
import type * as objects from '../../store/src/lib/operations/index.ts'
import type * as texts from '../../store/src/lib/operations-tada/index.ts'
import { type Client, operation } from './client.js'

export type Values = Record<string, any>
type Typed = (call: Call, variables: Values) => Promise<unknown>
type Operations = typeof objects | typeof texts

export const isMutation = (name: string) => /^mutation /m.test(operation(name))

/** The functions are named as the operations are: `CartDetails` is `cartDetails`. */
export const operationsOf = (set: Operations) =>
  Object.entries(set).flatMap(([name, value]) =>
    typeof value === 'function' ? [name[0]!.toUpperCase() + name.slice(1)] : [],
  )

/** Where the function has no flag of its own: it asks for the part when the value for it is there. */
const forTyped: Record<string, (variables: Values) => Values> = {
  Catalogue: ({ inCategory, category, ...rest }) => ({ ...rest, ...(inCategory && { category }) }),
  AdminProduct: ({ edit, id }) => (edit ? { id } : {}),
  SaveProduct: ({ withVariants, variants, ...rest }) => ({ ...rest, ...(withVariants && { variants }) }),
}

export const callOf = (client: Client): Call => ({
  fetch: (path, init) => client.request(String(path), init),
})

export type Ask = (
  client: Client,
  name: string,
  variables: Values,
) => Promise<{ data: any; errors: unknown[] }>

/** What the functions of a set answer, in the shape of an answer to the text. The checkout is asked with `partial`. */
export const answersOf =
  (set: Operations): Ask =>
  async (client, name, variables) => {
    const run = (set as unknown as Record<string, Typed>)[name[0]!.toLowerCase() + name.slice(1)]!
    const answer = (await run(callOf(client), forTyped[name]?.(variables) ?? variables)) as Values
    return name === 'Checkout' ? (answer as Awaited<ReturnType<Ask>>) : { data: answer, errors: [] }
  }

/** The same of the objects. */
export const objectAnswers =
  (set: typeof objects): Ask =>
  async (client, name, variables) => {
    const answer = await answersOf(set)(client, name, variables)
    if (name === 'AdminProduct') {
      // The one operation that asks for more than its text: see TYPES.md of `store`.
      expect(answer.data.admin.__typename).toBe('Admin')
      delete answer.data.admin.__typename
    }
    return answer
  }

/** Two stores differ in their ids and times. An id becomes its number in the answer, so equal ones stay equal. */
export function comparable(answer: unknown): unknown {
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

/** The other ways of the queries: the other side of a condition, a variable left out, null, nothing found. */
export const otherWays: [name: string, variables: Values][] = [
  ['Home', { perCategory: 1 }],
  ['Catalogue', { inCategory: false }],
  ['Catalogue', { inCategory: false, first: 2, sort: 'RATING' }],
  ['Catalogue', { inCategory: true, category: 'shirts', first: 2 }],
  ['Catalogue', { inCategory: true, category: 'nothing' }],
  ['Catalogue', { inCategory: false, filter: null, after: null }],
  ['Suggestions', { text: 's' }],
  ['ProductDetails', { slug: 'nothing' }],
  ['ProductReviews', { slug: 'linen-shirt' }],
  ['Layout', {}],
  ['CartDetails', {}],
  ['CheckoutDetails', {}],
  ['Orders', {}],
]
export const otherWaysOfAdmin: [name: string, variables: Values][] = [
  ['AdminProduct', { edit: false }],
  ['AdminProducts', {}],
  ['AdminOrders', {}],
  ['AdminOrders', { status: [], first: 1 }],
]

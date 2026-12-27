// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import {
  createGraphqlClient,
  type GraphqlDocument,
  type GraphqlFault,
  type GraphqlSchema,
  type ResultOf,
  type Selection,
} from '../../src/client/index.js'
import { type Book, type BookInput, type Query, type Role, schema } from '../client/graphql-schema.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <A, B>(_equal: Equal<A, B>) => {}

export const gql = createGraphqlClient(schema, { baseUrl: 'https://api.example.com' })
declare const wide: boolean
declare const id: string
declare const input: BookInput

export async function answers() {
  const nested = await gql.query({
    book: { $: { id }, title: true, year: true, author: { name: true, books: { id: true } } },
    books: { reviews: { $: { first: 1 }, stars: true, at: true } },
    failing: true,
  })
  same<
    typeof nested,
    {
      book: { title: string; year: number | null; author: { name: string; books: { id: string }[] } } | null
      books: { reviews: { stars: number; at: string }[] }[]
      failing: string | null
    }
  >(true)

  const aliased = await gql.query({
    'latest:books': { $: { first: 3 }, 'euros:price': { $: { currency: 'EUR' } }, cover: true },
    'staff:readers': { $: { role: 'LIBRARIAN', ids: ['1'] } },
    settings: { $: { of: { any: ['thing'] } } },
  })
  same<
    typeof aliased,
    { latest: { euros: number | null; cover: string }[]; staff: string[]; settings: unknown }
  >(true)

  const { search, node } = await gql.query({
    search: {
      $: { text: 'a' },
      __typename: true,
      $on: { Book: { title: true }, Author: { name: true } },
    },
    node: { $: { id }, id: true, $on: { Book: { year: true } } },
  })
  same<typeof search, ({ __typename: 'Book'; title: string } | { __typename: 'Author'; name: string })[]>(
    true,
  )
  same<typeof node, { id: string; year: number | null } | { id: string } | null>(true)
  for (const hit of search) if (hit.__typename === 'Book') same<typeof hit.title, string>(true)

  // A case that is not asked for has the fields of the others alone.
  const some = await gql.query({
    search: { $: { text: 'a' }, __typename: true, $on: { Book: { title: true } } },
  })
  same<typeof some.search, ({ __typename: 'Book'; title: string } | { __typename: 'Author' })[]>(true)

  const maybe = await gql.query({
    book: { $: { id }, title: wide, ...(wide && { year: true }), author: wide && { name: true } },
    failing: false,
  })
  same<typeof maybe, { book: { title?: string; year?: number | null; author?: { name: string } } | null }>(
    true,
  )

  const partial = await gql.query({ failing: true }, { partial: true })
  same<typeof partial, { data: { failing: string | null } | null; errors: GraphqlFault[] }>(true)

  const added = await gql.mutation({ addBook: { $: { input }, id: true } })
  same<typeof added, { addBook: { id: string } | null }>(true)
  await gql.mutation({
    addBook: { $: { input: { title: 'Dune', tags: [{ name: 'new', role: 'READER' }] } }, id: true },
  })

  const events = gql.subscription({ reviewAdded: { $: { bookId: id }, stars: true } })
  same<typeof events, AsyncIterable<{ reviewAdded: { stars: number } | null }>>(true)
  const parts = gql.subscription({ count: true }, { partial: true, retry: false })
  same<typeof parts, AsyncIterable<{ data: { count: number | null } | null; errors: GraphqlFault[] }>>(true)

  const document = gql.document('query', { failing: true }, 'Name')
  same<typeof document, GraphqlDocument<{ failing: string | null }>>(true)
}

const card = { title: true, author: { name: true } } as const satisfies Selection<Book>
same<ResultOf<Book, typeof card>, { title: string; author: { name: string } }>(true)

// A `load` of SvelteKit: what the page gets is inferred, and nothing is written by hand.
export const load = async ({ params }: { params: { id: string } }) => {
  const { book, latest } = await gql.query({
    book: { $: { id: params.id }, ...card, year: true },
    'latest:books': { $: { first: 3 }, title: true },
  })
  return { book, latest }
}
export type PageData = Awaited<ReturnType<typeof load>>
same<
  PageData,
  {
    book: { title: string; author: { name: string }; year: number | null } | null
    latest: { title: string }[]
  }
>(true)
/** The whole answer, and the calls of the other forms. */
export const loadAll = () => gql.query({ search: { $: { text: 'a' }, $on: { Book: card } } })
export const loadPartly = () => gql.query({ book: { $: { id: '1' }, ...card } }, { partial: true })
export const added = () => gql.subscription({ reviewAdded: { $: { bookId: '1' }, stars: true } })
export const documentOf = () => gql.document('query', { book: { $: { id: '1' }, ...card } })

// SvelteKit gives each `load` a `fetch` of its own.
export const loadWith = ({ fetch }: { fetch: typeof globalThis.fetch }) =>
  gql.query({ failing: true }, { fetch, partial: true })

const misspelled = { titel: true } as const
export function mistakes() {
  // @ts-expect-error: a field that is not there
  gql.query({ boook: { $: { id }, title: true } })
  // @ts-expect-error: two levels down
  gql.query({ book: { $: { id }, author: { name: true, nam: true } } })
  // @ts-expect-error: under an alias
  gql.query({ 'latest:books': { title: true, titel: true } })
  // @ts-expect-error: the field of an alias
  gql.query({ 'latest:boks': { title: true } })
  // @ts-expect-error: the field of an alias, further down
  gql.query({ books: { title: true, 'name:titel': true } })
  // @ts-expect-error: in a case
  gql.query({ search: { $: { text: 'a' }, $on: { Book: { title: true, name: true } } } })
  // @ts-expect-error: a case that is not there, alone
  gql.query({ search: { $: { text: 'a' }, $on: { Review: { stars: true } } } })
  // @ts-expect-error: a case that is not there, beside one that is
  gql.query({ search: { $: { text: 'a' }, $on: { Book: { title: true }, Review: { stars: true } } } })
  // @ts-expect-error: a constant for several queries
  gql.query({ books: { title: true, ...misspelled } })
  // @ts-expect-error: the same constant where it is written
  void ({ title: true, titel: true } as const satisfies Selection<Book>)
  // @ts-expect-error: the same, further down
  void ({ author: { nam: true } } as const satisfies Selection<Book>)

  // @ts-expect-error: a missing argument
  gql.query({ book: { title: true } })
  // @ts-expect-error: an argument of another type
  gql.query({ book: { $: { id: 7 }, title: true } })
  // @ts-expect-error: an argument that the field does not have
  gql.query({ book: { $: { id, first: 1 }, title: true } })
  void gql.query({ books: { related: { title: true } } }) // it has a default
  // @ts-expect-error: and still it cannot be null
  gql.query({ books: { related: { $: { first: null }, title: true } } })
  // @ts-expect-error: a value that the enum does not have
  gql.query({ readers: { $: { role: 'ADMIN' } } })
  // @ts-expect-error: a field that the input does not have
  gql.mutation({ addBook: { $: { input: { title: 'Dune', yaer: 1965 } }, id: true } })
  // @ts-expect-error: the same in a list
  gql.mutation({ addBook: { $: { input: { title: 'Dune', tags: [{ name: 'a', rol: 1 }] } }, id: true } })
  // @ts-expect-error: a field that the input needs
  gql.mutation({ addBook: { $: { input: { year: 1965 } }, id: true } })
  // @ts-expect-error: `true` for an object
  gql.query({ books: true })
  // @ts-expect-error: fields under a plain field
  gql.query({ failing: { title: true } })
  // @ts-expect-error: a plain field without the argument that it needs
  gql.query({ books: { price: true } })
  // @ts-expect-error: a stream option of a query
  gql.query({ failing: true }, { retry: false })
}

/** Constants without `as const satisfies`: what they ask for is not known, and the compiler still comes to an end. */
export function open(some: Selection<Book>, one: { id: true } | { title: true }) {
  void gql.query({ search: { $: { text: 'a' }, $on: { Book: some, Author: { first: some } } }, books: some })
  void gql.query({ search: { $: { text: 'a' }, $on: { Book: one, Author: { 'x:first': one } } }, books: one })
}

/** What such a constant asks for is not known: each field may be there, and no other name is. */
export async function unknownAnswer(some: Selection<Query>) {
  const answer = await gql.query(some)
  same<(typeof answer)['failing'], string | null | undefined>(true)
  same<NonNullable<NonNullable<(typeof answer)['book']>['author']>['name'], string | undefined>(true)
  // @ts-expect-error: a name that the schema does not have
  void answer.anything
  // @ts-expect-error: nor does an object in it
  void answer.book?.anything
}

/** What the server would refuse in every case. */
export function never() {
  // @ts-expect-error: no field
  gql.query({})
  // @ts-expect-error: no field that is not left out
  gql.query({ failing: false })
  // @ts-expect-error: arguments alone
  gql.query({ book: { $: { id } } })
  // @ts-expect-error: no field further down
  gql.query({ books: { title: true, author: { name: undefined } } })
  // @ts-expect-error: no case
  gql.query({ search: { $: { text: 'a' }, $on: {} } })
  // @ts-expect-error: a case without a field
  gql.query({ search: { $: { text: 'a' }, __typename: true, $on: { Book: {} } } })
  // @ts-expect-error: two fields of a subscription
  gql.subscription({ count: true, live: true })
  // @ts-expect-error: the same field twice
  gql.subscription({ count: true, 'other:count': true })
  // @ts-expect-error: no field of a subscription's own
  gql.subscription({ __typename: true })
  // @ts-expect-error: the same under an alias, in a document
  gql.document('subscription', { 'a:__typename': true })
  void gql.subscription({ 'n:count': true, live: false })
  void gql.query({ books: { title: wide } }) // asks `__typename` when it is `false`
}

export function withoutRoots(only: GraphqlSchema<{ query: Query }>) {
  const reader = createGraphqlClient(only)
  void reader.query({ failing: true })
  // @ts-expect-error: the schema has no mutation
  reader.mutation({ addBook: { $: { input }, id: true } })
  // @ts-expect-error: and no subscription
  reader.subscription({ count: true })
}

// Input types that lead to themselves, lists that a caller may not change, and a scalar typed as `any`.
interface Filter {
  name?: string | null
  and?: Filter[] | null
}
interface Odd {
  __typename: 'Odd'
  rows: string[]
  any: any
  $?: { rows: { filter?: Filter | null; roles?: Role[] | null } }
}
export function odd(only: GraphqlSchema<{ query: Odd }>, filter: Filter, roles: Role[]) {
  const reader = createGraphqlClient(only)
  const rows = reader.query({ rows: { $: { filter, roles } }, any: true })
  same<typeof rows, Promise<{ rows: string[]; any: any }>>(true)
  void reader.query({ rows: { $: { filter: { and: [{ name: 'a' }, { and: [filter] }] } } } })
  // @ts-expect-error: deep in a filter
  void reader.query({ rows: { $: { filter: { and: [{ nam: 'a' }] } } } })
}

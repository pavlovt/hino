/** The front end. Nothing here is from the server but `graphql-schema.ts`, which `write-types.ts` makes. */
import { type GraphqlClient, GraphqlError, type Selection } from 'hinojs/client'
import type { Book, Schema } from './graphql-schema.js'

type Gql = GraphqlClient<Schema>

/** What every list of books shows. `as const` keeps `true`, and `satisfies` checks the names. */
const card = { title: true, author: { name: true } } as const satisfies Selection<Book>

/** One field may be refused and the others count, so `partial` gives the errors beside the data. */
export async function bookPage(gql: Gql, id: string) {
  const { data, errors } = await gql.query(
    { book: { $: { id }, ...card, borrower: true }, 'others:books': { $: { first: 5 }, ...card } },
    { name: 'BookPage', partial: true },
  )
  return { book: data?.book, others: data?.others ?? [], refused: errors.map(({ path }) => path?.join('.')) }
}

/** The token, or `null` for a wrong name or password. */
export async function signIn(gql: Gql, name: string, password: string) {
  try {
    return (await gql.mutation({ login: { $: { name, password } } })).login
  } catch (error) {
    if (error instanceof GraphqlError && error.code === 'UNAUTHENTICATED') return null
    throw error
  }
}

/** Calls `show` for each new review until `signal` is aborted. A stream that was cut is opened again. */
export async function watchReviews(
  gql: Gql,
  bookId: string,
  show: (stars: number) => void,
  signal: AbortSignal,
) {
  const reviews = gql.subscription({ reviewAdded: { $: { bookId }, stars: true } }, { signal })
  try {
    for await (const { reviewAdded } of reviews) if (reviewAdded) show(reviewAdded.stars)
  } catch (error) {
    if (!signal.aborted) throw error // left on purpose
  }
}

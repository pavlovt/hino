// The parts of an answer that components take. They come from the operations, so none is written by hand.
import type { catalogue, home, suggestions } from '#lib/operations/index.ts'

/** What the search box offers: products and categories. */
export type Suggested = NonNullable<Awaited<ReturnType<typeof suggestions>>['suggestions']>

/** A product card. Every list of products asks for the fields that `Home` asks for. */
export type Card = NonNullable<Awaited<ReturnType<typeof home>>['newest']>['items'][number]

/** A page of the catalogue. */
export type CardPage = NonNullable<Awaited<ReturnType<typeof catalogue>>['products']>

// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run. What an operation answers is
// compared with what its GraphQL text in `store-api/operations/` means, written out by hand.
import type { GraphqlFault } from 'hinojs/client'
import { gql } from '../src/lib/gql.ts'
import type * as operations from '../src/lib/operations/index.ts'
import type { PageServerData } from '../src/routes/$types'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <A, B>(_equal: Equal<A, B>) => {}
type Answer<Name extends Exclude<keyof typeof operations, 'stockChanged'>> = Awaited<
  ReturnType<(typeof operations)[Name]>
>
type Variables<Name extends keyof typeof operations> = Parameters<(typeof operations)[Name]>[1]

// A union, and a field of it that can be null in one case only.
type Suggestion = NonNullable<Answer<'suggestions'>['suggestions']>[number]
same<
  Suggestion,
  | { __typename: 'Product'; slug: string; name: string; description: string; priceFrom: number }
  | { __typename: 'Category'; slug: string; name: string; about: string | null }
>(true)

// An interface with its two cases, and `__typename` that tells them apart.
type Line = NonNullable<Answer<'cartDetails'>['cart']>['lines'][number]
same<
  Line,
  | {
      __typename: 'ProductLine'
      id: string
      total: number
      quantity: number
      unitPrice: number
      problem: 'SOLD_OUT' | 'NOT_ENOUGH' | null
      variant: {
        id: string
        stock: number
        options: { name: string; value: string }[]
        product: { slug: string; name: string; photo: { url: string; alt: string } | null }
      }
    }
  | { __typename: 'VoucherLine'; id: string; total: number; code: string; label: string }
>(true)
export function narrowed(line: Line) {
  if (line.__typename === 'VoucherLine') return line.code
  // @ts-expect-error: a line of a product has no code
  void line.code
  return line.variant.product.name
}

// Only one of the two cases is asked for more, without and with `__typename`.
same<
  Answer<'addToCart'>,
  {
    addToCart: {
      itemCount: number
      subtotal: number
      total: number
      lines: ({ id: string; quantity: number } | {})[]
    } | null
  }
>(true)
same<
  NonNullable<Answer<'applyVoucher'>['applyVoucher']>['lines'][number],
  | { __typename: 'VoucherLine'; id: string; code: string; label: string; total: number }
  | { __typename: 'ProductLine' }
>(true)

// `lines` of a fragment and `lines` beside it, joined by hand.
same<
  NonNullable<Answer<'checkoutDetails'>['cart']>['lines'][number],
  | {
      __typename: 'ProductLine'
      total: number
      id: string
      quantity: number
      variant: { options: { name: string; value: string }[]; product: { name: string } }
      problem: 'SOLD_OUT' | 'NOT_ENOUGH' | null
    }
  | { __typename: 'VoucherLine'; total: number; id: string; code: string; label: string }
>(true)

// One field under two names with other arguments, and a list by cursor in a list.
interface Card {
  id: string
  slug: string
  name: string
  badge: string | null
  priceFrom: number
  inStock: boolean
  rating: number | null
  photo: { url: string; alt: string } | null
}
type Flat<T> = { [K in keyof T]: T[K] }
same<
  Answer<'home'>,
  {
    newest: { items: Flat<Card>[] } | null
    bestRated: { items: Flat<Card & { reviewCount: number }>[] } | null
    categories: { slug: string; name: string; products: { items: Flat<Card>[] } | null }[]
  }
>(true)

// `@include` and `@skip`: a field that may not be asked for is optional.
same<
  Answer<'catalogue'>,
  {
    category?: {
      name: string
      description: string | null
      parent: { slug: string; name: string } | null
      children: { slug: string; name: string }[]
      products: { items: Flat<Card>[]; next: string | null; total: number } | null
    } | null
    products?: { items: Flat<Card>[]; next: string | null; total: number } | null
  }
>(true)

// Two mutations, and the second may be left out.
same<
  Answer<'saveProduct'>,
  {
    product: { id: string; slug: string; name: string; badge: string | null; published: boolean } | null
    withVariants?: {
      id: string
      priceFrom: number
      variants: { id: string; sku: string; price: number }[]
    } | null
  }
>(true)

// The errors beside the data.
same<
  Answer<'checkout'>,
  {
    data: {
      checkout: {
        order: { id: string; status: 'PENDING' | 'PAID' | 'SHIPPED' | 'CANCELLED'; total: number }
        payment: { id: string; status: 'OPEN' | 'SUCCEEDED' | 'FAILED' } | null
      } | null
    } | null
    errors: GraphqlFault[]
  }
>(true)

same<
  ReturnType<typeof operations.stockChanged>,
  AsyncIterable<{ stockChanged: { id: string; stock: number }[] | null }>
>(true)

// The variables: an input object with a list, and null against left out.
void ({ id: '1', changes: { badge: null } } satisfies Variables<'saveProduct'>)
void ({ id: '1', changes: {}, variants: [{ sku: 'A', price: 1 }] } satisfies Variables<'saveProduct'>)
void ({
  category: 'shirts',
  filter: { text: 'a', maxPrice: null },
  sort: 'RATING',
} satisfies Variables<'catalogue'>)
void ({
  // @ts-expect-error: a flag with a default can be left out and not be null
  filter: { inStock: null },
} satisfies Variables<'catalogue'>)
const typo = { sku: 'A', price: '1' }
// @ts-expect-error: a price is a number
void ({ id: '1', changes: {}, variants: [typo] } satisfies Variables<'saveProduct'>)
const noList = { name: 'a', slug: 'a', categoryId: '1', variants: null }
// @ts-expect-error: `variants` is a list
void ({ input: noList } satisfies Variables<'createProduct'>)

export function mistakes(fetch: typeof globalThis.fetch) {
  const description = { description: true } as const
  // @ts-expect-error: a field that the schema does not have
  void gql.query({ product: { $: { slug: 'a' }, name: true, prize: true } }, { fetch })
  // @ts-expect-error: the same in a list
  void gql.query({ categories: { products: { items: { prize: true } } } })
  // @ts-expect-error: an argument that is needed
  void gql.query({ product: { name: true } })
  // @ts-expect-error: a value that the enum does not have
  void gql.query({ products: { $: { sort: 'CHEAPEST' }, next: true } })
  void gql.query({
    // @ts-expect-error: one name for `String!` and `String`
    suggestions: { $: { text: 'a' }, $on: { Product: description, Category: description } },
  })
  void gql.query({
    // @ts-expect-error: one name for a number and an object
    cart: { lines: { $on: { ProductLine: { 'what:quantity': true }, VoucherLine: { 'what:code': true } } } },
  })
  // @ts-expect-error: a list where the text of GraphQL may have one value
  void gql.query({ viewer: { orders: { $: { status: 'PAID' }, total: true } } })
}

// What the page gets is the answer, with nothing written by hand between them.
same<
  NonNullable<PageServerData['newest']>['items'][number],
  {
    id: string
    slug: string
    name: string
    badge: string | null
    priceFrom: number
    inStock: boolean
    rating: number | null
    photo: { url: string; alt: string } | null
  }
>(true)

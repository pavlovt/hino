// The header, the home page, the catalogue and a product.
import type { Selection } from 'hinojs/client'
import { type Args, type Call, gql } from '../gql.ts'
import type { Category, Product, ProductPage, Query, ReviewPage } from '../graphql-schema.ts'

const productCard = {
  id: true,
  slug: true,
  name: true,
  badge: true,
  priceFrom: true,
  inStock: true,
  rating: true,
  photo: { url: true, alt: true },
} as const satisfies Selection<Product>

const productCards = { items: productCard, next: true } as const satisfies Selection<ProductPage>

const categoryIntro = {
  name: true,
  description: true,
  parent: { slug: true, name: true },
  children: { slug: true, name: true },
} as const satisfies Selection<Category>

const reviewList = {
  items: {
    id: true,
    rating: true,
    title: true,
    text: true,
    createdAt: true,
    author: { id: true, name: true },
  },
  next: true,
} as const satisfies Selection<ReviewPage>

/** Every page: the header. */
export const layout = (call: Call) =>
  gql.query(
    {
      currency: true,
      viewer: { name: true, role: true },
      cart: { itemCount: true },
      categories: { slug: true, name: true, children: { slug: true, name: true } },
    },
    { ...call, name: 'Layout' },
  )

/** Every page: the search box. `description` can be null in one type only, so it needs two names. */
export const suggestions = (call: Call, { text }: { text: string }) =>
  gql.query(
    {
      suggestions: {
        $: { text },
        __typename: true,
        $on: {
          Product: { slug: true, name: true, description: true, priceFrom: true },
          Category: { slug: true, name: true, 'about:description': true },
        },
      },
    },
    { ...call, name: 'Suggestions' },
  )

/** `/` */
export const home = (call: Call, { perCategory = 4 }: { perCategory?: number } = {}) =>
  gql.query(
    {
      'newest:products': { $: { first: 8 }, items: productCard },
      'bestRated:products': {
        $: { sort: 'RATING', filter: { minRating: 4, inStock: true }, first: 8 },
        items: { ...productCard, reviewCount: true },
      },
      categories: {
        slug: true,
        name: true,
        products: { $: { sort: 'RATING', first: perCategory }, items: productCard },
      },
    },
    { ...call, name: 'Home' },
  )

/** `/products`, and `/categories/[slug]` with a `category`. The next page asks for the cards alone. */
export const catalogue = (
  call: Call,
  {
    category,
    nextPage = false,
    ...page
  }: Args<Query, 'products'> & { category?: string; nextPage?: boolean },
) => {
  const inCategory = category !== undefined
  const list = { $: page, ...productCards, total: !nextPage }
  return gql.query(
    {
      category: inCategory && { $: { slug: category }, ...(!nextPage && categoryIntro), products: list },
      products: !inCategory && list,
    },
    { ...call, name: 'Catalogue' },
  )
}

/** `/products/[slug]` */
export const productDetails = (call: Call, { slug, reviews = 5 }: { slug: string; reviews?: number }) =>
  gql.query(
    {
      viewer: { id: true },
      product: {
        $: { slug },
        ...productCard,
        description: true,
        category: { slug: true, name: true, parent: { slug: true, name: true } },
        photos: { id: true, url: true, alt: true, width: true, height: true },
        variants: { id: true, sku: true, price: true, stock: true, options: { name: true, value: true } },
        reviewCount: true,
        reviews: { $: { first: reviews }, ...reviewList },
        related: productCard,
      },
    },
    { ...call, name: 'ProductDetails' },
  )

/** `/products/[slug]`: more reviews, and the choice of the stars. */
export const productReviews = (call: Call, { slug, ...page }: { slug: string } & Args<Product, 'reviews'>) =>
  gql.query(
    { product: { $: { slug }, reviews: { $: page, ...reviewList, total: true } } },
    { ...call, name: 'ProductReviews' },
  )

/** `/products/[slug]`, while it is open. The first event is the stock as it is now. */
export const stockChanged = (call: Call, { productId }: { productId: string }) =>
  gql.subscription(
    { stockChanged: { $: { productId }, id: true, stock: true } },
    { ...call, name: 'StockChanged' },
  )

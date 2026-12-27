// The header, the home page, the catalogue and a product.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'

const ProductCard = graphql(`
  fragment ProductCard on Product {
    id
    slug
    name
    badge
    priceFrom
    inStock
    rating
    photo {
      url
      alt
    }
  }
`)

const ProductCards = graphql(
  `
    fragment ProductCards on ProductPage {
      items {
        ...ProductCard
      }
      next
    }
  `,
  [ProductCard],
)

const CategoryIntro = graphql(`
  fragment CategoryIntro on Category {
    name
    description
    parent {
      slug
      name
    }
    children {
      slug
      name
    }
  }
`)

const Reviews = graphql(`
  fragment Reviews on ReviewPage {
    items {
      id
      rating
      title
      text
      createdAt
      author {
        id
        name
      }
    }
    next
  }
`)

const Layout = graphql(`
  query Layout {
    currency
    viewer {
      name
      role
    }
    cart {
      itemCount
    }
    categories {
      slug
      name
      children {
        slug
        name
      }
    }
  }
`)

/** Every page: the header. */
export const layout = (call: Call) => gql.send(Layout, {}, call)

const Suggestions = graphql(`
  query Suggestions($text: String!) {
    suggestions(text: $text) {
      __typename
      ... on Product {
        slug
        name
        description
        priceFrom
      }
      ... on Category {
        slug
        name
        about: description
      }
    }
  }
`)

/** Every page: the search box. `description` can be null in one type only, so it needs two names. */
export const suggestions = (call: Call, args: VariablesOf<typeof Suggestions>) =>
  gql.send(Suggestions, args, call)

const Home = graphql(
  `
    query Home($perCategory: Int! = 4) {
      newest: products(first: 8) {
        items {
          ...ProductCard
        }
      }
      bestRated: products(sort: RATING, filter: { minRating: 4, inStock: true }, first: 8) {
        items {
          ...ProductCard
          reviewCount
        }
      }
      categories {
        slug
        name
        products(sort: RATING, first: $perCategory) {
          items {
            ...ProductCard
          }
        }
      }
    }
  `,
  [ProductCard],
)

/** `/` */
export const home = (call: Call, args: VariablesOf<typeof Home> = {}) =>
  gql.send(Home, args, call)

const Catalogue = graphql(
  `
    query Catalogue(
      $category: String! = ""
      $inCategory: Boolean!
      $filter: ProductFilter
      $sort: ProductSort! = NEWEST
      $first: Int = 24
      $after: String
    ) {
      category(slug: $category) @include(if: $inCategory) {
        ...CategoryIntro
        products(filter: $filter, sort: $sort, first: $first, after: $after) {
          ...ProductCards
          total
        }
      }
      products(filter: $filter, sort: $sort, first: $first, after: $after) @skip(if: $inCategory) {
        ...ProductCards
        total
      }
    }
  `,
  [CategoryIntro, ProductCards],
)

/** `/products`, and `/categories/[slug]` with a `category`. */
export const catalogue = (call: Call, args: Omit<VariablesOf<typeof Catalogue>, 'inCategory'>) =>
  gql.send(Catalogue, { ...args, inCategory: args.category !== undefined }, call)

const ProductDetails = graphql(
  `
    query ProductDetails($slug: String!, $reviews: Int! = 5) {
      viewer {
        id
      }
      product(slug: $slug) {
        ...ProductCard
        description
        category {
          slug
          name
          parent {
            slug
            name
          }
        }
        photos {
          id
          url
          alt
          width
          height
        }
        variants {
          id
          sku
          price
          stock
          options {
            name
            value
          }
        }
        reviewCount
        viewerCanReview
        reviews(first: $reviews) {
          ...Reviews
        }
        related {
          ...ProductCard
        }
      }
    }
  `,
  [ProductCard, Reviews],
)

/** `/products/[slug]` */
export const productDetails = (call: Call, args: VariablesOf<typeof ProductDetails>) =>
  gql.send(ProductDetails, args, call)

const ProductReviews = graphql(
  `
    query ProductReviews($slug: String!, $minRating: Int, $first: Int, $after: String) {
      product(slug: $slug) {
        reviews(minRating: $minRating, first: $first, after: $after) {
          ...Reviews
          total
        }
      }
    }
  `,
  [Reviews],
)

/** `/products/[slug]`: more reviews, and the choice of the stars. */
export const productReviews = (call: Call, args: VariablesOf<typeof ProductReviews>) =>
  gql.send(ProductReviews, args, call)

const StockChanged = graphql(`
  subscription StockChanged($productId: ID!) {
    stockChanged(productId: $productId) {
      id
      stock
    }
  }
`)

/** `/products/[slug]`, while it is open. The first event is the stock as it is now. */
export const stockChanged = (call: Call, args: VariablesOf<typeof StockChanged>) =>
  gql.listen(StockChanged, args, call)

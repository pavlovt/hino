// The header, the home page, the catalogue and a product.
import type { ResultOf } from 'gql.tada';
import { graphql } from './graphql';
import { ViewerFields } from './viewer';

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
`);

const ProductCards = graphql(
  `
    fragment ProductCards on ProductPage {
      items {
        ...ProductCard
      }
      next
      total
    }
  `,
  [ProductCard],
);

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
`);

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
`);

/** Every page: the header. */
export const Layout = graphql(
  `
    query Layout {
      currency
      viewer {
        ...ViewerFields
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
  `,
  [ViewerFields],
);

/** Every page: the search box. `description` can be null in one type only, so it needs two names. */
export const Suggestions = graphql(`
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
`);

/** `/` */
export const Home = graphql(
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
);

/** `/products` and `/search`, and `/categories/:slug` with `inCategory`. */
export const Catalogue = graphql(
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
        }
      }
      products(filter: $filter, sort: $sort, first: $first, after: $after) @skip(if: $inCategory) {
        ...ProductCards
      }
    }
  `,
  [CategoryIntro, ProductCards],
);

/** `/products/:slug` */
export const ProductDetails = graphql(
  `
    query ProductDetails($slug: String!, $reviews: Int! = 5) {
      viewer {
        ...ViewerFields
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
  [ProductCard, Reviews, ViewerFields],
);

/** `/products/:slug`: older reviews, and the choice of the stars. */
export const ProductReviews = graphql(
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
);

/** `/products/:slug`, while it is open. The first event is the stock as it is now. */
export const StockChanged = graphql(`
  subscription StockChanged($productId: ID!) {
    stockChanged(productId: $productId) {
      id
      stock
      product {
        inStock
      }
    }
  }
`);

export const AddReview = graphql(`
  mutation AddReview($input: ReviewInput!) {
    addReview(input: $input) {
      id
      rating
      title
      text
      createdAt
      product {
        id
        rating
        reviewCount
      }
    }
  }
`);

/** A product card. */
export type Card = ResultOf<typeof ProductCard>;
/** A page of the catalogue. */
export type CardPage = ResultOf<typeof ProductCards>;
/** What the search box offers: products and categories. */
export type Suggested = NonNullable<ResultOf<typeof Suggestions>['suggestions']>;

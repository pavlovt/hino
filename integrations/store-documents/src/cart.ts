// The cart. The query and every mutation select the same fields, so that the answer of a mutation is what the
// cart's page shows, and `set()` takes it as it is. In the SvelteKit store each mutation asks for a few fields only.
import type { ResultOf } from 'gql.tada';
import { graphql } from './graphql';
import { ViewerFields } from './viewer';

const CartFields = graphql(`
  fragment CartFields on Cart {
    itemCount
    subtotal
    total
    lines {
      __typename
      id
      total
      ... on ProductLine {
        quantity
        unitPrice
        problem
        variant {
          id
          stock
          options {
            name
            value
          }
          product {
            slug
            name
            photo {
              url
              alt
            }
          }
        }
      }
      ... on VoucherLine {
        code
        label
      }
    }
  }
`);

/** `/cart` */
export const CartDetails = graphql(
  `
    query CartDetails {
      viewer {
        ...ViewerFields
      }
      cart {
        ...CartFields
      }
    }
  `,
  [CartFields, ViewerFields],
);

export const AddToCart = graphql(
  `
    mutation AddToCart($variantId: ID!, $quantity: Int = 1) {
      addToCart(variantId: $variantId, quantity: $quantity) {
        ...CartFields
      }
    }
  `,
  [CartFields],
);

/** Every quantity of the form, or 0 for a line that is removed. */
export const ChangeCart = graphql(
  `
    mutation ChangeCart($changes: [CartLineChange!]!) {
      changeCart(changes: $changes) {
        ...CartFields
      }
    }
  `,
  [CartFields],
);

export const ApplyVoucher = graphql(
  `
    mutation ApplyVoucher($code: String!) {
      applyVoucher(code: $code) {
        ...CartFields
      }
    }
  `,
  [CartFields],
);

export type CartAnswer = ResultOf<typeof CartFields>;

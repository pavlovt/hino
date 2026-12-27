// The cart, and putting something in it.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'

const CartTotals = graphql(`
  fragment CartTotals on Cart {
    itemCount
    subtotal
    total
  }
`)

const CartDetails = graphql(
  `
    query CartDetails {
      cart {
        ...CartTotals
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
    }
  `,
  [CartTotals],
)

/** `/cart` */
export const cartDetails = (call: Call) => gql.send(CartDetails, {}, call)

const AddToCart = graphql(
  `
    mutation AddToCart($variantId: ID!, $quantity: Int = 1) {
      addToCart(variantId: $variantId, quantity: $quantity) {
        ...CartTotals
        lines {
          ... on ProductLine {
            id
            quantity
          }
        }
      }
    }
  `,
  [CartTotals],
)

export const addToCart = (call: Call, args: VariablesOf<typeof AddToCart>) =>
  gql.send(AddToCart, args, call)

const ChangeCart = graphql(
  `
    mutation ChangeCart($changes: [CartLineChange!]!) {
      changeCart(changes: $changes) {
        ...CartTotals
        lines {
          __typename
          id
          total
          ... on ProductLine {
            quantity
            problem
          }
        }
      }
    }
  `,
  [CartTotals],
)

/** Every quantity of the form, or 0 for a line that is removed. */
export const changeCart = (call: Call, args: VariablesOf<typeof ChangeCart>) =>
  gql.send(ChangeCart, args, call)

const ApplyVoucher = graphql(
  `
    mutation ApplyVoucher($code: String!) {
      applyVoucher(code: $code) {
        ...CartTotals
        lines {
          __typename
          ... on VoucherLine {
            id
            code
            label
            total
          }
        }
      }
    }
  `,
  [CartTotals],
)

export const applyVoucher = (call: Call, args: VariablesOf<typeof ApplyVoucher>) =>
  gql.send(ApplyVoucher, args, call)

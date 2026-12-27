// The checkout and its payment.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'
import { AddressFields } from './shared.ts'

const LineSummary = graphql(`
  fragment LineSummary on CartLine {
    __typename
    total
    ... on ProductLine {
      quantity
      variant {
        options {
          name
          value
        }
        product {
          name
        }
      }
    }
    ... on VoucherLine {
      code
      label
    }
  }
`)

const CartSummary = graphql(`
  fragment CartSummary on Cart {
    itemCount
    subtotal
    total
  }
`)

const CheckoutDetails = graphql(
  `
    query CheckoutDetails {
      viewer {
        name
        email
        lastAddress {
          ...AddressFields
        }
      }
      cart {
        ...CartSummary
        lines {
          ...LineSummary
          id
          ... on ProductLine {
            problem
          }
        }
      }
    }
  `,
  [AddressFields, CartSummary, LineSummary],
)

/**
 * `/checkout`. In `store-api/operations/` the fragment `CartSummary` has `lines` too. gql.tada types a list that is asked
 * for in two places as `A[] & B[]`, and then `lines.map` knows only the fields of one. So `lines` is asked for once.
 */
export const checkoutDetails = (call: Call) => gql.send(CheckoutDetails, {}, call)

const Checkout = graphql(`
  mutation Checkout($input: CheckoutInput!) {
    checkout(input: $input) {
      order {
        id
        status
        total
      }
      payment {
        id
        status
      }
    }
  }
`)

/**
 * Orders the cart. It does not throw for a field that failed: `payment` can fail while `order` is there, and
 * then the order is placed. Without an `order`, `errors` says why.
 */
export const checkout = (call: Call, args: VariablesOf<typeof Checkout>) =>
  gql.send(Checkout, args, { ...call, partial: true })

const PayOrder = graphql(`
  mutation PayOrder($id: ID!, $paymentToken: String!) {
    payOrder(id: $id, paymentToken: $paymentToken) {
      id
      status
      payment {
        id
        status
      }
    }
  }
`)

/** `/account/orders/[id]`: pays an order again. */
export const payOrder = (call: Call, args: VariablesOf<typeof PayOrder>) =>
  gql.send(PayOrder, args, call)

// The checkout and its payment.
import type { ArgumentsOf, Selection } from 'hinojs/client'
import { type Call, gql } from '../gql.ts'
import type { Cart, CartLine, Mutation } from '../graphql-schema.ts'
import { addressFields } from './shared.ts'

const lineSummary = {
  __typename: true,
  total: true,
  $on: {
    ProductLine: {
      quantity: true,
      variant: { options: { name: true, value: true }, product: { name: true } },
    },
    VoucherLine: { code: true, label: true },
  },
} as const satisfies Selection<CartLine>

const cartSummary = {
  itemCount: true,
  subtotal: true,
  total: true,
  lines: lineSummary,
} as const satisfies Selection<Cart>

/** `/checkout`. GraphQL joins `lines` of the fragment and `lines` beside it. A spread does not: by hand here. */
export const checkoutDetails = (call: Call) =>
  gql.query(
    {
      viewer: { name: true, email: true, lastAddress: addressFields },
      cart: {
        ...cartSummary,
        lines: {
          ...lineSummary,
          id: true,
          $on: {
            ...lineSummary.$on,
            ProductLine: { ...lineSummary.$on.ProductLine, problem: true },
          },
        },
      },
    },
    { ...call, name: 'CheckoutDetails' },
  )

/**
 * Orders the cart. It does not throw for a field that failed: `payment` can fail while `order` is there, and
 * then the order is placed. Without an `order`, `errors` says why.
 */
export const checkout = (call: Call, args: ArgumentsOf<Mutation, 'checkout'>) =>
  gql.mutation(
    {
      checkout: {
        $: args,
        order: { id: true, status: true, total: true },
        payment: { id: true, status: true },
      },
    },
    { ...call, name: 'Checkout', partial: true },
  )

/** `/account/orders/[id]`: pays an order again. */
export const payOrder = (call: Call, args: ArgumentsOf<Mutation, 'payOrder'>) =>
  gql.mutation(
    { payOrder: { $: args, id: true, status: true, payment: { id: true, status: true } } },
    { ...call, name: 'PayOrder' },
  )

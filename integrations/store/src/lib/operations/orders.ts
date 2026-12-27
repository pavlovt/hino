// The orders of the account.
import { type Args, type Call, gql } from '../gql.ts'
import type { Mutation, Viewer } from '../graphql-schema.ts'
import { orderFields, orderStateFields } from './shared.ts'

/** `/account/orders` */
export const orders = (call: Call, args: Omit<Args<Viewer, 'orders'>, 'first'> = {}) =>
  gql.query(
    {
      viewer: {
        orders: {
          $: args,
          items: {
            id: true,
            status: true,
            placedAt: true,
            total: true,
            items: { name: true, quantity: true },
          },
          next: true,
          total: true,
        },
      },
    },
    { ...call, name: 'Orders' },
  )

/** `/account/orders/[id]` */
export const orderDetails = (call: Call, args: Args<Viewer, 'order'>) =>
  gql.query({ viewer: { order: { $: args, ...orderFields } } }, { ...call, name: 'OrderDetails' })

/** `/account/orders/[id]`, asked again until the payment has ended. */
export const orderState = (call: Call, args: Args<Viewer, 'order'>) =>
  gql.query(
    { viewer: { order: { $: args, status: true, payment: { status: true } } } },
    { ...call, name: 'OrderState' },
  )

export const cancelOrder = (call: Call, args: Args<Mutation, 'cancelOrder'>) =>
  gql.mutation({ cancelOrder: { $: args, ...orderStateFields } }, { ...call, name: 'CancelOrder' })

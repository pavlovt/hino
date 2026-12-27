// The orders of the account.
import type { ArgumentsOf } from 'hinojs/client'
import { type Call, gql } from '../gql.ts'
import type { Mutation, Viewer } from '../graphql-schema.ts'
import { orderFields, orderStateFields } from './shared.ts'

/** `/account/orders` */
export const orders = (call: Call, args: Omit<ArgumentsOf<Viewer, 'orders'>, 'first'> = {}) =>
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
export const orderDetails = (call: Call, args: ArgumentsOf<Viewer, 'order'>) =>
  gql.query({ viewer: { order: { $: args, ...orderFields } } }, { ...call, name: 'OrderDetails' })

export const cancelOrder = (call: Call, args: ArgumentsOf<Mutation, 'cancelOrder'>) =>
  gql.mutation({ cancelOrder: { $: args, ...orderStateFields } }, { ...call, name: 'CancelOrder' })

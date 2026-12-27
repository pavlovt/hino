// The orders of the account.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'
import { OrderFields, OrderStateFields } from './shared.ts'

const Orders = graphql(`
  query Orders($status: [OrderStatus!], $after: String) {
    viewer {
      orders(status: $status, after: $after) {
        items {
          id
          status
          placedAt
          total
          items {
            name
            quantity
          }
        }
        next
        total
      }
    }
  }
`)

/** `/account/orders` */
export const orders = (call: Call, args: VariablesOf<typeof Orders> = {}) =>
  gql.send(Orders, args, call)

const OrderDetails = graphql(
  `
    query OrderDetails($id: ID!) {
      viewer {
        order(id: $id) {
          ...OrderFields
        }
      }
    }
  `,
  [OrderFields],
)

/** `/account/orders/[id]` */
export const orderDetails = (call: Call, args: VariablesOf<typeof OrderDetails>) =>
  gql.send(OrderDetails, args, call)

const CancelOrder = graphql(
  `
    mutation CancelOrder($id: ID!) {
      cancelOrder(id: $id) {
        ...OrderStateFields
      }
    }
  `,
  [OrderStateFields],
)

export const cancelOrder = (call: Call, args: VariablesOf<typeof CancelOrder>) =>
  gql.send(CancelOrder, args, call)

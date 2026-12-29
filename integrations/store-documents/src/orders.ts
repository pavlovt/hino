// The checkout and the orders of the account.
import type { ResultOf } from 'gql.tada';
import { graphql } from './graphql';
import { ViewerFields } from './viewer';

export const AddressFields = graphql(`
  fragment AddressFields on Address {
    name
    street
    extra
    postcode
    city
    country
  }
`);

const LineSummary = graphql(`
  fragment LineSummary on CartLine {
    __typename
    id
    total
    ... on ProductLine {
      quantity
      problem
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
`);

/** `/checkout` */
export const CheckoutDetails = graphql(
  `
    query CheckoutDetails {
      viewer {
        ...ViewerFields
        email
        lastAddress {
          ...AddressFields
        }
      }
      cart {
        itemCount
        subtotal
        total
        lines {
          ...LineSummary
        }
      }
    }
  `,
  [AddressFields, LineSummary, ViewerFields],
);

/** `payment` can fail while `order` is there, and then the order is placed. */
export const Checkout = graphql(`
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
`);

// The query and the two mutations of an order select the same fields, for `set()`.
export const OrderFields = graphql(
  `
    fragment OrderFields on Order {
      id
      status
      placedAt
      note
      discount
      total
      history {
        status
        at
      }
      payment {
        id
        status
        amount
      }
      address {
        ...AddressFields
      }
      items {
        id
        name
        quantity
        unitPrice
        total
        options {
          name
          value
        }
        product {
          slug
          photo {
            url
            alt
          }
        }
      }
    }
  `,
  [AddressFields],
);

/** `/account/orders/:id` */
export const OrderDetails = graphql(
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
);

/** Pays an order again. */
export const PayOrder = graphql(
  `
    mutation PayOrder($id: ID!, $paymentToken: String!) {
      payOrder(id: $id, paymentToken: $paymentToken) {
        ...OrderFields
      }
    }
  `,
  [OrderFields],
);

export const CancelOrder = graphql(
  `
    mutation CancelOrder($id: ID!) {
      cancelOrder(id: $id) {
        ...OrderFields
      }
    }
  `,
  [OrderFields],
);

/** `/account`: the list, with a filter and pages. */
export const Orders = graphql(`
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
`);

export type Order = ResultOf<typeof OrderFields>;
export type Address = ResultOf<typeof AddressFields>;

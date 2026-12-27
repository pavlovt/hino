// What the operations of several files ask for: the named fragments of the GraphQL text.
import { graphql } from '../graphql.ts'

export const AddressFields = graphql(`
  fragment AddressFields on Address {
    name
    street
    extra
    postcode
    city
    country
  }
`)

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
)

export const OrderStateFields = graphql(`
  fragment OrderStateFields on Order {
    id
    status
    history {
      status
      at
    }
  }
`)

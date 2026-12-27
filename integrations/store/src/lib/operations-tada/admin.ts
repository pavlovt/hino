// What an admin reads and changes.
import type { VariablesOf } from 'gql.tada'
import { type Call, gql } from '../gql.ts'
import { graphql } from '../graphql.ts'
import { OrderFields, OrderStateFields } from './shared.ts'

const CategoryChoice = graphql(`
  fragment CategoryChoice on Category {
    id
    name
  }
`)

const ProductForm = graphql(`
  fragment ProductForm on Product {
    id
    slug
    name
    description
    badge
    published
    category {
      id
    }
    photos {
      id
      url
      alt
    }
    variants {
      id
      sku
      price
      supplierPrice
      stock
      options {
        name
        value
      }
    }
  }
`)

const AdminProducts = graphql(`
  query AdminProducts($text: String, $maxStock: Int, $published: Boolean, $after: String) {
    admin {
      products(text: $text, maxStock: $maxStock, published: $published, after: $after) {
        items {
          id
          name
          published
          category {
            name
          }
          variants {
            id
            sku
            price
            stock
          }
        }
        next
        total
      }
    }
  }
`)

/** `/admin/products` */
export const adminProducts = (call: Call, args: VariablesOf<typeof AdminProducts> = {}) =>
  gql.send(AdminProducts, args, call)

const AdminProduct = graphql(
  `
    query AdminProduct($id: ID! = "", $edit: Boolean!) {
      categories {
        ...CategoryChoice
        children {
          ...CategoryChoice
        }
      }
      admin {
        product(id: $id) @include(if: $edit) {
          ...ProductForm
        }
      }
    }
  `,
  [CategoryChoice, ProductForm],
)

/** `/admin/products/[id]`, and `/admin/products/new` without an `id`: only the list for the form. */
export const adminProduct = (call: Call, { id }: Pick<VariablesOf<typeof AdminProduct>, 'id'> = {}) =>
  gql.send(AdminProduct, { id, edit: id !== undefined }, call)

const AdminOrders = graphql(`
  query AdminOrders($status: [OrderStatus!]! = [PAID], $first: Int! = 20, $after: String) {
    admin {
      unpaid: orders(status: [PENDING], first: 0) {
        total
      }
      toShip: orders(status: PAID, first: 0) {
        total
      }
      orders(status: $status, first: $first, after: $after) {
        items {
          id
          status
          placedAt
          total
          customer {
            name
          }
        }
        next
      }
    }
  }
`)

/** `/admin/orders`. Two of the three ask for a number only, with `first: 0`. */
export const adminOrders = (call: Call, args: VariablesOf<typeof AdminOrders> = {}) =>
  gql.send(AdminOrders, args, call)

const AdminOrder = graphql(
  `
    query AdminOrder($id: ID!) {
      admin {
        order(id: $id) {
          ...OrderFields
          customer {
            id
            name
            email
          }
        }
      }
    }
  `,
  [OrderFields],
)

/** `/admin/orders/[id]` */
export const adminOrder = (call: Call, args: VariablesOf<typeof AdminOrder>) =>
  gql.send(AdminOrder, args, call)

const CreateProduct = graphql(`
  mutation CreateProduct($input: ProductInput!) {
    createProduct(input: $input) {
      id
    }
  }
`)

export const createProduct = (call: Call, args: VariablesOf<typeof CreateProduct>) =>
  gql.send(CreateProduct, args, call)

const SaveProduct = graphql(`
  mutation SaveProduct(
    $id: ID!
    $changes: ProductChanges!
    $variants: [VariantInput!]! = []
    $withVariants: Boolean!
  ) {
    product: updateProduct(id: $id, changes: $changes) {
      id
      slug
      name
      badge
      published
    }
    withVariants: saveVariants(productId: $id, variants: $variants) @include(if: $withVariants) {
      id
      priceFrom
      variants {
        id
        sku
        price
      }
    }
  }
`)

/**
 * Two mutations. They run one after the other, and the first stays done when the second fails. In `changes` a
 * field that is null is not the same as one that is left out.
 */
export const saveProduct = (call: Call, args: Omit<VariablesOf<typeof SaveProduct>, 'withVariants'>) =>
  gql.send(SaveProduct, { ...args, withVariants: args.variants !== undefined }, call)

const RemovePhoto = graphql(`
  mutation RemovePhoto($id: ID!) {
    removePhoto(id: $id) {
      id
      photos {
        id
        url
        alt
      }
    }
  }
`)

export const removePhoto = (call: Call, args: VariablesOf<typeof RemovePhoto>) =>
  gql.send(RemovePhoto, args, call)

const ChangeStock = graphql(`
  mutation ChangeStock($changes: [StockChange!]!) {
    changeStock(changes: $changes) {
      id
      stock
      product {
        id
        inStock
      }
    }
  }
`)

/** The answer is a list. */
export const changeStock = (call: Call, args: VariablesOf<typeof ChangeStock>) =>
  gql.send(ChangeStock, args, call)

const ShipOrder = graphql(
  `
    mutation ShipOrder($id: ID!) {
      shipOrder(id: $id) {
        ...OrderStateFields
      }
    }
  `,
  [OrderStateFields],
)

export const shipOrder = (call: Call, args: VariablesOf<typeof ShipOrder>) =>
  gql.send(ShipOrder, args, call)

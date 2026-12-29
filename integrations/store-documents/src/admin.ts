// What an admin reads and changes. A mutation that answers with a product or an order selects the fields of its page, so
// that `set()` takes the answer as it is. In the SvelteKit store each mutation asks for a few fields only.
import type { ResultOf } from 'gql.tada';
import { graphql } from './graphql';
import { OrderFields } from './orders';

const AdminProductFields = graphql(`
  fragment AdminProductFields on Product {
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
`);

/** `/admin` */
export const AdminProducts = graphql(`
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
`);

/** `/admin/products/:id` */
export const AdminProduct = graphql(
  `
    query AdminProduct($id: ID!) {
      admin {
        product(id: $id) {
          ...AdminProductFields
        }
      }
    }
  `,
  [AdminProductFields],
);

/**
 * The categories for the form of a product. It is a query of its own, so that the answer of a mutation is all of
 * `AdminProduct`. `admin` is in it to refuse who is none, on the page of a new product.
 */
export const CategoryChoices = graphql(`
  query CategoryChoices {
    categories {
      id
      name
      children {
        id
        name
      }
    }
    admin {
      __typename
    }
  }
`);

/** `/admin/orders`. Two of the three ask for a number only, with `first: 0`. */
export const AdminOrders = graphql(`
  query AdminOrders($status: [OrderStatus!]! = [PAID], $after: String) {
    admin {
      unpaid: orders(status: [PENDING], first: 0) {
        total
      }
      toShip: orders(status: [PAID], first: 0) {
        total
      }
      orders(status: $status, after: $after) {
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
`);

const AdminOrderFields = graphql(
  `
    fragment AdminOrderFields on Order {
      ...OrderFields
      customer {
        id
        name
        email
      }
    }
  `,
  [OrderFields],
);

/** `/admin/orders/:id` */
export const AdminOrder = graphql(
  `
    query AdminOrder($id: ID!) {
      admin {
        order(id: $id) {
          ...AdminOrderFields
        }
      }
    }
  `,
  [AdminOrderFields],
);

export const CreateProduct = graphql(`
  mutation CreateProduct($input: ProductInput!) {
    createProduct(input: $input) {
      id
    }
  }
`);

/**
 * Two mutations. They run one after the other, and the first stays done when the second fails. In `changes` a
 * field that is null is not the same as one that is left out.
 */
export const SaveProduct = graphql(
  `
    mutation SaveProduct(
      $id: ID!
      $changes: ProductChanges!
      $variants: [VariantInput!]! = []
      $withVariants: Boolean!
    ) {
      fields: updateProduct(id: $id, changes: $changes) {
        ...AdminProductFields
      }
      variants: saveVariants(productId: $id, variants: $variants) @include(if: $withVariants) {
        ...AdminProductFields
      }
    }
  `,
  [AdminProductFields],
);

export const RemovePhoto = graphql(
  `
    mutation RemovePhoto($id: ID!) {
      removePhoto(id: $id) {
        ...AdminProductFields
      }
    }
  `,
  [AdminProductFields],
);

export const ChangeStock = graphql(`
  mutation ChangeStock($changes: [StockChange!]!) {
    changeStock(changes: $changes) {
      id
      stock
    }
  }
`);

export const ShipOrder = graphql(
  `
    mutation ShipOrder($id: ID!) {
      shipOrder(id: $id) {
        ...AdminOrderFields
      }
    }
  `,
  [AdminOrderFields],
);

/** A product as the form of its page has it. */
export type EditedProduct = ResultOf<typeof AdminProductFields>;
/** The categories at the top, with those below them. */
export type Choices = ResultOf<typeof CategoryChoices>['categories'];

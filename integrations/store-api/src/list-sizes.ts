import type { GraphqlCostOptions } from 'hinojs/graphql'

/**
 * How long each list can be, for `cost.fields` of `graphql()`. An argument `first` has a largest value in
 * `most`. A number is a limit that the store keeps by itself. Why each has its value: SCHEMA.md
 */
export const listSizes = {
  'Query.products': { size: 'first', most: 48, list: 'items' },
  'Query.suggestions': { size: 'first', most: 10 },
  'Query.categories': { size: 12 },
  'Category.children': { size: 12 },
  'Category.products': { size: 'first', most: 48, list: 'items' },
  'Product.photos': { size: 8 },
  'Product.variants': { size: 20 },
  'Product.reviews': { size: 'first', most: 20, list: 'items' },
  'Product.related': { size: 'first', most: 8 },
  'Variant.options': { size: 3 },
  'Cart.lines': { size: 30 },
  'Viewer.orders': { size: 'first', most: 20, list: 'items' },
  'Order.history': { size: 4 },
  'Order.items': { size: 30 },
  'OrderItem.options': { size: 3 },
  'Admin.products': { size: 'first', most: 50, list: 'items' },
  'Admin.orders': { size: 'first', most: 50, list: 'items' },
  'Mutation.changeStock': { size: 50 },
  'Subscription.stockChanged': { size: 20 },
}

/**
 * What the operations in `operations/` need, and little more. `scripts/check-operations.ts` fails when one of
 * them needs more, and prints what each needs.
 */
export const limits = { maxDepth: 6, maxRootFields: 4, cost: 1800 }

/** The limits as `graphql()` and `graphqlCost()` take them: the app and the check of the operations. */
export const graphqlLimits = {
  maxDepth: limits.maxDepth,
  maxRootFields: limits.maxRootFields,
  cost: { max: limits.cost, fields: listSizes },
} satisfies GraphqlCostOptions

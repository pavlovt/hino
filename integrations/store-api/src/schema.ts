// The tables and their relations. Drizzle Kit loads this file by itself to write migrations, so it
// imports nothing from Hino. Money is a whole number of cents. The values of the enums are those of the
// GraphQL schema, so nothing has to translate them.
import { defineRelations, sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { account, authRelations, session, user, verification } from './auth-schema.js'

export { account, session, user, verification }

export interface VariantOption {
  name: string
  value: string
}

export interface Address {
  name: string
  street: string
  extra: string | null
  postcode: string
  city: string
  country: string
}

const id = () => uuid().primaryKey().default(sql`gen_random_uuid()`)
// Milliseconds, as a `Date` has them. With PostgreSQL's microseconds a cursor made from a `Date` would
// point beside its row.
const moment = () => timestamp({ withTimezone: true, precision: 3 }).notNull().defaultNow()
/** The order in which rows were added: two rows of one transaction have the same time. */
const added = () => integer().generatedAlwaysAsIdentity()

export const orderStatus = pgEnum('order_status', ['PENDING', 'PAID', 'SHIPPED', 'CANCELLED'])
export const paymentStatus = pgEnum('payment_status', ['OPEN', 'SUCCEEDED', 'FAILED'])

export const categories = pgTable(
  'categories',
  {
    id: id(),
    parentId: uuid().references((): AnyPgColumn => categories.id),
    slug: text().notNull().unique('categories_slug_unique'),
    name: text().notNull(),
    description: text(),
    position: integer().notNull().default(0),
  },
  (table) => [index().on(table.parentId, table.position)],
)

export const products = pgTable(
  'products',
  {
    id: id(),
    categoryId: uuid()
      .notNull()
      .references(() => categories.id),
    slug: text().notNull().unique('products_slug_unique'),
    name: text().notNull(),
    description: text().notNull().default(''),
    badge: text(),
    published: boolean().notNull().default(false),
    createdAt: moment(),
  },
  (table) => [index().on(table.categoryId), index().on(table.createdAt, table.id)],
)

export const variants = pgTable(
  'variants',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    sku: text().notNull().unique('variants_sku_unique'),
    price: integer().notNull(),
    /** What the store pays for it. Null when it is not known. For an admin only. */
    supplierPrice: integer(),
    stock: integer().notNull().default(0),
    options: jsonb().$type<VariantOption[]>().notNull().default([]),
    added: added(),
  },
  (table) => [
    index().on(table.productId, table.added),
    check('variants_price_check', sql`${table.price} >= 0`),
    check('variants_supplier_price_check', sql`${table.supplierPrice} >= 0`),
    check('variants_stock_check', sql`${table.stock} >= 0`),
  ],
)

export const photos = pgTable(
  'photos',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    url: text().notNull(),
    alt: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    added: added(),
  },
  (table) => [index().on(table.productId, table.added)],
)

export const reviews = pgTable(
  'reviews',
  {
    id: id(),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    // Null when the account was removed: the review stays.
    authorId: text().references(() => user.id, { onDelete: 'set null' }),
    rating: integer().notNull(),
    title: text().notNull(),
    text: text().notNull().default(''),
    createdAt: moment(),
  },
  (table) => [
    index().on(table.productId, table.createdAt, table.id),
    unique('reviews_one_each').on(table.productId, table.authorId),
    check('reviews_rating_check', sql`${table.rating} between 1 and 5`),
  ],
)

export const vouchers = pgTable(
  'vouchers',
  {
    id: id(),
    // In capitals.
    code: text().notNull().unique('vouchers_code_unique'),
    // One of the two.
    percent: integer(),
    amount: integer(),
    /** How many more orders can have it. Null for no limit. */
    usesLeft: integer(),
  },
  (table) => [
    check('vouchers_kind_check', sql`num_nonnulls(${table.percent}, ${table.amount}) = 1`),
    check('vouchers_percent_check', sql`${table.percent} between 1 and 100`),
    check('vouchers_amount_check', sql`${table.amount} > 0`),
    check('vouchers_uses_check', sql`${table.usesLeft} >= 0`),
  ],
)

export const carts = pgTable(
  'carts',
  {
    id: id(),
    // One of the two: the account, or the hash of the token in the cookie.
    userId: text()
      .unique('carts_user_unique')
      .references(() => user.id, { onDelete: 'cascade' }),
    tokenHash: text().unique('carts_token_unique'),
    voucherId: uuid().references(() => vouchers.id, { onDelete: 'set null' }),
    createdAt: moment(),
  },
  (table) => [check('carts_owner_check', sql`num_nonnulls(${table.userId}, ${table.tokenHash}) = 1`)],
)

export const cartLines = pgTable(
  'cart_lines',
  {
    id: id(),
    cartId: uuid()
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    variantId: uuid()
      .notNull()
      .references(() => variants.id, { onDelete: 'cascade' }),
    quantity: integer().notNull(),
    added: added(),
  },
  (table) => [
    unique('cart_lines_variant_unique').on(table.cartId, table.variantId),
    check('cart_lines_quantity_check', sql`${table.quantity} > 0`),
  ],
)

export const keptAddresses = pgTable('kept_addresses', {
  userId: text()
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  address: jsonb().$type<Address>().notNull(),
})

export const orders = pgTable(
  'orders',
  {
    id: id(),
    // No `onDelete`: an account that has ordered cannot be removed, since `Order.customer` is never null.
    userId: text()
      .notNull()
      .references(() => user.id),
    status: orderStatus().notNull().default('PENDING'),
    // A copy: it stays what it was on the day of the order.
    address: jsonb().$type<Address>().notNull(),
    note: text(),
    voucherId: uuid().references(() => vouchers.id, { onDelete: 'set null' }),
    /** Zero or negative. */
    discount: integer().notNull().default(0),
    total: integer().notNull(),
    placedAt: moment(),
  },
  (table) => [
    index().on(table.userId, table.placedAt, table.id),
    index().on(table.placedAt, table.id),
    check('orders_total_check', sql`${table.total} >= 0 and ${table.discount} <= 0`),
  ],
)

export const orderItems = pgTable(
  'order_items',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: uuid().references(() => products.id, { onDelete: 'set null' }),
    variantId: uuid().references(() => variants.id, { onDelete: 'set null' }),
    name: text().notNull(),
    options: jsonb().$type<VariantOption[]>().notNull(),
    unitPrice: integer().notNull(),
    quantity: integer().notNull(),
    added: added(),
  },
  (table) => [index().on(table.orderId, table.added), index().on(table.productId)],
)

/** Each state that an order has had. The key allows each state once, so there are four at most. */
export const orderEvents = pgTable(
  'order_events',
  {
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: orderStatus().notNull(),
    at: moment(),
  },
  (table) => [primaryKey({ columns: [table.orderId, table.status] })],
)

export const payments = pgTable(
  'payments',
  {
    id: id(),
    orderId: uuid()
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: paymentStatus().notNull().default('OPEN'),
    amount: integer().notNull(),
    createdAt: moment(),
    added: added(),
  },
  (table) => [index().on(table.orderId, table.added)],
)

const tables = {
  user,
  session,
  account,
  verification,
  categories,
  products,
  variants,
  photos,
  reviews,
  vouchers,
  carts,
  cartLines,
  keptAddresses,
  orders,
  orderItems,
  orderEvents,
  payments,
}

export const relations = {
  ...defineRelations(tables, (r) => ({
    variants: {
      product: r.one.products({ from: r.variants.productId, to: r.products.id, optional: false }),
    },
    carts: {
      voucher: r.one.vouchers({ from: r.carts.voucherId, to: r.vouchers.id }),
      lines: r.many.cartLines({ from: r.carts.id, to: r.cartLines.cartId }),
    },
    cartLines: {
      variant: r.one.variants({ from: r.cartLines.variantId, to: r.variants.id, optional: false }),
    },
    orders: {
      customer: r.one.user({ from: r.orders.userId, to: r.user.id, optional: false }),
      items: r.many.orderItems({ from: r.orders.id, to: r.orderItems.orderId }),
      events: r.many.orderEvents({ from: r.orders.id, to: r.orderEvents.orderId }),
      payments: r.many.payments({ from: r.orders.id, to: r.payments.orderId }),
    },
    orderItems: {
      order: r.one.orders({ from: r.orderItems.orderId, to: r.orders.id, optional: false }),
    },
  })),
  ...authRelations,
}

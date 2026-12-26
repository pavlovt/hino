// The tables, and nothing else from the application. Drizzle Kit loads this file by itself to
// write migrations, so it imports no service. `hinojs/outbox` is an installed package for it.
import { defineRelations } from 'drizzle-orm'
import { index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { outboxTable } from 'hinojs/outbox'

export const customers = pgTable('customers', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique('customers_email_unique'),
})

export const products = pgTable('products', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  sku: text().notNull().unique('products_sku_unique'),
  name: text().notNull(),
  price: integer().notNull(), // in cents: a float cannot hold 0.10
})

export const orders = pgTable(
  'orders',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer('customer_id')
      .notNull()
      .references(() => customers.id),
    status: text({ enum: ['placed', 'confirmed', 'shipped', 'cancelled'] })
      .notNull()
      .default('placed'),
    total: integer().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // The list, without and with a status. Each index has the filter first and then the order of the
  // list, so a page is read from the index and nothing is sorted.
  (t) => [
    index('orders_customer').on(t.customerId, t.createdAt, t.id),
    index('orders_customer_status').on(t.customerId, t.status, t.createdAt, t.id),
  ],
)

// The price as it was when it was sold: the product may cost more tomorrow.
export const orderLines = pgTable(
  'order_lines',
  {
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id),
    quantity: integer().notNull(),
    price: integer().notNull(),
  },
  // A product is once in an order. The key begins with the order, so it finds the lines too.
  (t) => [primaryKey({ columns: [t.orderId, t.productId] })],
)

// The messages that are not sent yet: see docs/outbox.md.
export const outboxMessages = outboxTable()

export const relations = defineRelations(
  { customers, products, orders, orderLines, outboxMessages },
  (r) => ({
    orders: {
      customer: r.one.customers({ from: r.orders.customerId, to: r.customers.id, optional: false }),
      lines: r.many.orderLines({ from: r.orders.id, to: r.orderLines.orderId }),
    },
    orderLines: {
      product: r.one.products({ from: r.orderLines.productId, to: r.products.id, optional: false }),
    },
  }),
)

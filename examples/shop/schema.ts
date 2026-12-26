// The tables, and nothing else from the application. Drizzle Kit loads this file by itself to
// write migrations, so it imports no service. All of them are in one file, because
// `defineRelations()` needs them together.
import { defineRelations, sql } from 'drizzle-orm'
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { outboxTable } from 'hinojs/outbox'

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique('users_email_unique'),
  passwordHash: text('password_hash').notNull(),
  role: text({ enum: ['customer', 'admin'] })
    .notNull()
    .default('customer'),
})

export const products = pgTable(
  'products',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    sku: text().notNull().unique('products_sku_unique'),
    name: text().notNull(),
    description: text().notNull().default(''),
    price: integer().notNull(), // in cents: a float cannot hold 0.10
    stock: integer().notNull().default(0),
    photo: text(), // the key in the storage
  },
  // The last word on "sold more than there was", whatever a future query forgets.
  (t) => [
    check('products_stock_not_negative', sql`${t.stock} >= 0`),
    check('products_price', sql`${t.price} > 0`),
  ],
)

export const orders = pgTable(
  'orders',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    status: text({ enum: ['pending', 'paid', 'cancelled'] })
      .notNull()
      .default('pending'),
    total: integer().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('orders_user').on(t.userId, t.id)],
)

// The name and the price as they were when it was sold: the product may change tomorrow.
export const orderItems = pgTable(
  'order_items',
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id),
    name: text().notNull(),
    price: integer().notNull(),
    quantity: integer().notNull(),
  },
  (t) => [index('order_items_order').on(t.orderId)],
)

export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id),
    amount: integer().notNull(),
    status: text({ enum: ['open', 'succeeded', 'failed'] })
      .notNull()
      .default('open'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // One payment at a time for an order, also if somebody forgets the lock in PaymentService.
  (t) => [uniqueIndex('payments_one_open').on(t.orderId).where(sql`${t.status} = 'open'`)],
)

// Messages that are stored with the data and not sent yet: see docs/outbox.md.
export const outboxMessages = outboxTable()

export const relations = defineRelations(
  { users, products, orders, orderItems, payments, outboxMessages },
  (r) => ({
    orders: {
      user: r.one.users({ from: r.orders.userId, to: r.users.id, optional: false }),
      items: r.many.orderItems({ from: r.orders.id, to: r.orderItems.orderId }),
      payments: r.many.payments({ from: r.orders.id, to: r.payments.orderId }),
    },
  }),
)

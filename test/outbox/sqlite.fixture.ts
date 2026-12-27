// The tables of fixture.ts, as SQLite has them.
import { defineRelations } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { sqliteOutboxTable } from '../../src/outbox/index.js'

export const orders = sqliteTable('orders', {
  id: integer().primaryKey({ autoIncrement: true }),
  sku: text().notNull(),
})
export const handled = sqliteTable('handled', { id: text().primaryKey() })
export const outboxMessages = sqliteOutboxTable()
export const relations = defineRelations({ orders, handled, outboxMessages })

export const NOW = `cast(unixepoch('subsec') * 1000 as integer)`
export const dropTables = `
  drop table if exists orders; drop table if exists handled; drop table if exists outbox_messages;
  drop table if exists elsewhere;
`
export const createTables = `
  create table orders (id integer primary key autoincrement, sku text not null);
  create table handled (id text primary key);
  create table outbox_messages (id integer primary key autoincrement, message_id text not null,
    kind text not null, name text not null, payload text, options text not null,
    attempts integer not null default 0, tried integer not null default false,
    created_at integer not null default (${NOW}),
    due_at integer not null default (${NOW}));
  create index outbox_messages_kind_tried_due_at_id_index on outbox_messages (kind, tried, due_at, id);
`

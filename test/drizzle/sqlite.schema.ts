// The tables of schema.ts, as SQLite has them.
import { defineRelations, sql } from 'drizzle-orm'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: integer().primaryKey({ autoIncrement: true }),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})

export const notes = sqliteTable('notes', {
  id: integer().primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  text: text().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch('subsec') * 1000)`),
})

export const orgs = sqliteTable('orgs', {
  slug: text().primaryKey(),
  title: text().notNull(),
})

export const memberships = sqliteTable(
  'memberships',
  {
    userId: integer('user_id').notNull(),
    orgSlug: text('org_slug').notNull(),
    role: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgSlug] })],
)

export const logs = sqliteTable('logs', {
  id: integer().notNull(),
  line: text().notNull(),
})

export const tags = sqliteTable('tags', {
  id: integer().primaryKey(),
  label: text(),
})

export const accounts = sqliteTable('accounts', {
  id: integer().primaryKey({ autoIncrement: true }),
  owner: text().notNull().unique(),
  balance: integer().notNull().default(0),
  version: integer().notNull().default(0),
  note: text(),
})

export const relations = defineRelations({ users, notes, orgs, memberships, logs, tags, accounts }, (r) => ({
  users: { notes: r.many.notes() },
  notes: { author: r.one.users({ from: r.notes.userId, to: r.users.id }) },
}))

export const createTables = `
  create table users (id integer primary key autoincrement, email text not null,
    name text not null, password_hash text not null, constraint users_email_unique unique (email));
  create table notes (id integer primary key autoincrement,
    user_id integer not null, text text not null,
    created_at integer not null default (unixepoch('subsec') * 1000),
    constraint notes_user_id_fk foreign key (user_id) references users(id) on delete cascade);
  create table orgs (slug text primary key, title text not null);
  create table memberships (user_id integer not null, org_slug text not null, role text not null,
    primary key (user_id, org_slug));
  create table logs (id integer not null, line text not null);
  create table tags (id integer primary key, label text);
  create table accounts (id integer primary key autoincrement, owner text not null,
    balance integer not null default 0, version integer not null default 0, note text,
    constraint accounts_owner_unique unique (owner));
`

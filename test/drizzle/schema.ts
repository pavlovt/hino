// Tables for the tests of hino/drizzle: the example's two, and three more for the key cases.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
})

export const notes = pgTable('notes', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  text: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

/** A key that is not called `id`. */
export const orgs = pgTable('orgs', {
  slug: text().primaryKey(),
  title: text().notNull(),
})

/** A key of two columns. */
export const memberships = pgTable(
  'memberships',
  {
    userId: integer('user_id').notNull(),
    orgSlug: text('org_slug').notNull(),
    role: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.orgSlug] })],
)

/** No key at all, but a column called `id`. */
export const logs = pgTable('logs', {
  id: integer().notNull(),
  line: text().notNull(),
})

/** A column that can be NULL. */
export const tags = pgTable('tags', {
  id: integer().primaryKey(),
  label: text(),
})

export const relations = defineRelations({ users, notes, orgs, memberships, logs, tags }, (r) => ({
  users: { notes: r.many.notes() },
  notes: { author: r.one.users({ from: r.notes.userId, to: r.users.id }) },
}))

/** The same tables as SQL. The tests create them directly; migrations are the example's subject. */
export const createTables = `
  create table users (id integer primary key generated always as identity, email text not null,
    name text not null, password_hash text not null, constraint users_email_unique unique (email));
  create table notes (id integer primary key generated always as identity,
    user_id integer not null, text text not null, created_at timestamptz not null default now(),
    constraint notes_user_id_fk foreign key (user_id) references users(id) on delete cascade);
  create table orgs (slug text primary key, title text not null);
  create table memberships (user_id integer not null, org_slug text not null, role text not null,
    primary key (user_id, org_slug));
  create table logs (id integer not null, line text not null);
  create table tags (id integer primary key, label text);
`

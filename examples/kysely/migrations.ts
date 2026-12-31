// The migrations, in the order of their names. A migration that was applied anywhere is not edited.
import { type Kysely, sql } from 'kysely'
import { type Migration, type MigrationProvider, Migrator } from 'kysely/migration'

const migrations: Record<string, Migration> = {
  '001_users_and_notes': {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable('users')
        .addColumn('id', 'integer', (column) => column.primaryKey().generatedAlwaysAsIdentity())
        .addColumn('email', 'text', (column) => column.notNull())
        .addColumn('name', 'text', (column) => column.notNull())
        .addColumn('password_hash', 'text', (column) => column.notNull())
        // Named, so that `databaseErrors()` can give it an answer of its own.
        .addUniqueConstraint('users_email_unique', ['email'])
        .execute()
      await db.schema
        .createTable('notes')
        .addColumn('id', 'integer', (column) => column.primaryKey().generatedAlwaysAsIdentity())
        .addColumn('user_id', 'integer', (column) =>
          column.notNull().references('users.id').onDelete('cascade'),
        )
        .addColumn('text', 'text', (column) => column.notNull())
        .execute()
    },
  },
  // The table of the outbox, with the SQL of docs/outbox.md.
  '002_outbox': {
    async up(db: Kysely<any>) {
      await sql`
        create table outbox_messages (
          id bigint primary key generated always as identity,
          message_id text not null,
          kind text not null,
          name text not null,
          payload text,
          options text not null,
          attempts integer not null default 0,
          tried boolean not null default false,
          created_at timestamptz not null default now(),
          due_at timestamptz not null default now()
        )
      `.execute(db)
      await sql`
        create index outbox_messages_kind_tried_due_at_id_index on outbox_messages (kind, tried, due_at, id)
      `.execute(db)
    },
  },
}

const provider: MigrationProvider = { getMigrations: async () => migrations }

/** Applies the migrations that the database does not have yet. */
export async function migrate(db: Kysely<any>) {
  const { error } = await new Migrator({ db, provider }).migrateToLatest()
  if (error) throw error
}

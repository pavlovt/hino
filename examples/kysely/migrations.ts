// The migrations, in the order of their names. A migration that was applied anywhere is not edited.
import type { Kysely } from 'kysely'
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
}

const provider: MigrationProvider = { getMigrations: async () => migrations }

/** Applies the migrations that the database does not have yet. */
export async function migrate(db: Kysely<any>) {
  const { error } = await new Migrator({ db, provider }).migrateToLatest()
  if (error) throw error
}

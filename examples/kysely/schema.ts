// The tables, for the query types. Kysely reads no schema from the database: these types say what the
// migrations in migrations.ts have made, and you keep the two alike.
import type { Generated } from 'kysely'

export interface Tables {
  users: {
    id: Generated<number>
    email: string
    name: string
    password_hash: string
  }
  notes: {
    id: Generated<number>
    user_id: number
    text: string
  }
}

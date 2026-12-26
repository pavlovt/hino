// brace-auth's configuration, a function of the database. It imports nothing from Hino, so the
// tool that makes the tables or a script can use it too.
import type { DatabaseSync } from 'node:sqlite'
import { createTables } from 'brace-auth'
import { createAuth } from 'brace-auth/hono'

export interface User {
  id: string
  email: string
  role: string
}

export const makeAuth = async (db: DatabaseSync, { twoFactorRequired = false } = {}) => {
  db.exec('PRAGMA foreign_keys = ON')
  await createTables(db)
  // A column of the application's own, added once.
  const columns = db.prepare('PRAGMA table_info(users)').all()
  if (!columns.some((column) => column.name === 'role')) {
    db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'")
  }
  return createAuth<User>(db, {
    issuer: 'Hino example',
    columns: ['role'],
    // The first account, made by POST /auth/setup, is the admin. Call it right after the
    // first start: until then, whoever comes first can.
    newAccount: (how) => ({ role: how.via === 'setup' ? 'admin' : 'member' }),
    me: (user) => ({ role: user.role }),
    // The routes at /auth/api-keys, where a signed-in user makes keys.
    apiKeys: true,
    twoFactorRequired: () => twoFactorRequired,
  })
}

export type Auth = Awaited<ReturnType<typeof makeAuth>>

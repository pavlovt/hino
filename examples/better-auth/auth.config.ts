// Read by better-auth's CLI only (`auth generate`), never by the application. It needs the
// configuration to know which tables the plugins add, and it does not connect.
import { drizzle } from 'drizzle-orm/node-postgres'
import { makeAuth } from './auth.js'

export const auth = makeAuth(drizzle('postgres://localhost/unused'), {
  secret: 'for-the-command-line-only-never-used',
  url: 'http://localhost:3000',
})

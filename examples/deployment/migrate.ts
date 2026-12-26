// Applies the migrations, before a new version starts. In the image: node dist/migrate.js
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { readEnvironment } from './config.js'

// Drizzle Kit is a development dependency, so it is not in the image: this is `drizzle-kit migrate`
// with the ORM alone. It has a connection of its own and not the `Database` of the app, whose
// `statement_timeout` would cut a long migration.
const db = drizzle(readEnvironment().DATABASE_URL)
try {
  await migrate(db, { migrationsFolder: './migrations' })
  console.log('The migrations are applied')
} finally {
  await db.$client.end() // an error goes on from here, and makes the exit code 1
}

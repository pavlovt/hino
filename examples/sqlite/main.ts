import { memoryDatabase } from 'hinojs/drizzle/node-sqlite'
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'
import { Database, migrations } from './database.js'

// Without DATABASE_FILE the database is in memory and gone with the process. With it, run
// `drizzle-kit migrate` first: see README.md.
const app = await buildApp(
  undefined,
  process.env.DATABASE_FILE ? [] : [await memoryDatabase(Database, { migrations })],
)

await listen(app, { port: Number(process.env.PORT ?? 3000) })

import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// DATABASE_URL, BETTER_AUTH_SECRET and BETTER_AUTH_URL must be set, and `drizzle-kit migrate`
// must have run: see README.md.
await listen(await buildApp(), { port: 3000 })

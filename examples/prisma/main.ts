import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// DATABASE_URL must be set, and `prisma migrate deploy` must have run: see README.md.
await listen(await buildApp(), { port: 3000 })

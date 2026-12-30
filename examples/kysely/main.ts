import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// DATABASE_URL must be set, and migrate.ts must have run: see README.md.
await listen(await buildApp(), { port: 3000 })

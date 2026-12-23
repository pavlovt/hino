import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// Try: curl localhost:3000/v1/users, then curl localhost:3000/v2/users
await listen(await buildApp(), { port: 3000 })

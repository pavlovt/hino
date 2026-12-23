import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// Try: curl localhost:3000/accounts/7/close, then curl localhost:3000/audit
await listen(await buildApp(), { port: 3000 })

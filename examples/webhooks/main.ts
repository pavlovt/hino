// ORDERS_WEBHOOK_SECRET=whsec_... GITHUB_WEBHOOK_SECRET=... node examples/webhooks/main.js
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

await listen(await buildApp(), { port: Number(process.env.PORT ?? 3000) })

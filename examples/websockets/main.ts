// npx tsx examples/websockets/main.ts, then open http://localhost:3000 in two windows.
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

await listen(await buildApp(), { port: Number(process.env.PORT ?? 3000) })

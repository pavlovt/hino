// The store by itself, on a port of its own: pnpm dev
import { listen } from 'hinojs/node'
import { startStore } from './index.js'

await listen(await startStore(), { port: Number(process.env.PORT ?? 4000) })

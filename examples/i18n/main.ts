import { listen } from 'hinojs/node'
import { build } from './app.js'

const app = await build()
await listen(app, { port: Number(process.env.PORT ?? 3000) })

/** `listen()` of `hinojs/node`, which runs on Node, Bun and Deno: docs/runtimes.md. */
import { createApp } from 'hinojs'
import { listen } from 'hinojs/node'
import { options } from './app.js'

const app = await createApp(options())
await listen(app, { port: 3000 })
console.log('listening on 3000')

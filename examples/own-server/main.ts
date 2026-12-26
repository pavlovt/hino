import { serve } from '@hono/node-server'
import { gracefulShutdown, websocket } from 'hinojs/node'
import { buildApp } from './app.js'

const app = await buildApp()
// `listen()` does all of this. Use it unless you have to set up the server yourself.
const ws = await websocket(app) // nothing, when no route is a WebSocket
const server = serve({
  fetch: app.fetch,
  port: Number(process.env.PORT ?? 3000),
  hostname: '127.0.0.1',
  ...(ws ? { websocket: ws } : {}),
})
gracefulShutdown(app, server, { shutdownDelay: 1_000, shutdownTimeout: 10_000, closeTimeout: 5_000 })

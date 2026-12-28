import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

const port = Number(process.env.PORT?.trim() || 3000)
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`PORT is not a port number: "${process.env.PORT}"`)
}

// Starts the server, and closes the app when the process is told to stop.
await listen(await buildApp(), { port })

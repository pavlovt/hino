import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// Starts the server, and closes the app when the process is told to stop.
await listen(await buildApp(), { port: Number(process.env.PORT ?? 3000) })

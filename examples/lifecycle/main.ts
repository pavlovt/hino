import { listen } from 'hino/node'
import { buildApp } from './app.js'

// On SIGTERM or SIGINT, listen() stops accepting connections, lets running requests
// finish for up to `shutdownTimeout`, then calls app.close(), which runs the shutdown hooks.
await listen(await buildApp(), { port: 3000, shutdownTimeout: 10_000 })

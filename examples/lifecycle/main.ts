import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// On SIGTERM or SIGINT, listen() first makes GET /health/ready answer 503 and waits
// `shutdownDelay`, so the load balancer stops sending requests. Then it stops accepting
// connections, lets running requests finish for up to `shutdownTimeout`, and calls
// app.close(), which runs the shutdown hooks.
await listen(await buildApp(), { port: 3000, shutdownDelay: 5_000, shutdownTimeout: 10_000 })

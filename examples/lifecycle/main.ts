import { listen } from 'hinojs/node'
import { buildApp } from './app.js'

// On SIGTERM or SIGINT, listen() first makes GET /health/ready answer 503 and waits
// `shutdownDelay`, so the load balancer stops sending requests. Then it stops accepting
// connections, lets running requests finish for up to `shutdownTimeout`, and calls
// app.close(), which runs the shutdown hooks.
// Only this machine can call it, behind a proxy on the same one; and a request has a minute to
// arrive, so that a slow sender does not hold a connection.
await listen(await buildApp(), {
  port: 3000,
  hostname: '127.0.0.1',
  requestTimeout: 60_000,
  shutdownDelay: 5_000,
  shutdownTimeout: 10_000,
})

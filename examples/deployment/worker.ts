// The worker. In the image: node dist/worker.js
import { listen } from 'hinojs/node'
import { buildWorker } from './app.js'
import { untilListening } from './boot.js'
import { readEnvironment } from './config.js'

const env = readEnvironment()

// It listens for the probes alone. No balancer sends it requests, so there is no `shutdownDelay`.
await untilListening(async () =>
  listen(await buildWorker(env), {
    port: env.PORT,
    shutdownTimeout: 5_000,
    // Longer than the longest job takes: after a signal no new job begins, and those that run finish.
    closeTimeout: 30_000,
  }),
)

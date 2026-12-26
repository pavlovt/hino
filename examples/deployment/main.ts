// The server. In the image: node dist/main.js
import { listen } from 'hinojs/node'
import { buildApp } from './app.js'
import { untilListening } from './boot.js'
import { readEnvironment } from './config.js'

const env = readEnvironment()

await untilListening(async () =>
  listen(await buildApp(env), {
    port: env.PORT,
    // Longer than the balancer keeps an idle connection: 60 seconds for an AWS Application Load Balancer.
    keepAliveTimeout: 65_000,
    // k8s/web.yaml gives these three, together, less than its terminationGracePeriodSeconds.
    shutdownDelay: 5_000, // the balancer stops sending requests; they are served meanwhile
    shutdownTimeout: 10_000, // requests in flight finish
    closeTimeout: 10_000, // the app closes: connections of the queue and the database
  }),
)

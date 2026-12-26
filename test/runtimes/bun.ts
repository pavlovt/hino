/** Hino on Bun, as docs/runtimes.md shows it. Run with `bun bun.ts`. */
import { createApp } from 'hinojs'
import { options } from './app.js'

declare const Bun: any

const app = await createApp(options())
// Bun closes a connection that is silent for 10 seconds. An EventLog stream says something every 15.
const server = Bun.serve({ port: 3000, idleTimeout: 30, fetch: app.fetch })
console.log(`listening on ${server.port}`)

async function shutDown(signal: string) {
  app.beginShutdown() // the readiness endpoint answers 503 from here on
  const stopped = server.stop() // no new connections; the requests that run go on
  await app.endStreams() // an open stream would hold the server
  // A client that never finishes its request must not hold the process.
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 10_000))])
  await app.close(signal)
  console.log('closed')
  process.exit(0)
}
process.once('SIGTERM', () => void shutDown('SIGTERM'))
process.once('SIGINT', () => void shutDown('SIGINT'))

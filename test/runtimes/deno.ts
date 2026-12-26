/** Hino on Deno, as docs/runtimes.md shows it. Run with `deno run --allow-net --allow-env --allow-read deno.ts`. */
import { createApp } from 'hinojs'
import { options } from './app.js'

declare const Deno: any

const app = await createApp(options())
const server = Deno.serve({ port: 3000 }, app.fetch)

async function shutDown(signal: string) {
  app.beginShutdown() // the readiness endpoint answers 503 from here on
  const stopped = server.shutdown() // no new connections; the requests that run go on
  await app.endStreams() // an open stream would hold the server
  // A client that never finishes its request must not hold the process.
  await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 10_000))])
  await app.close(signal)
  console.log('closed')
  process.exit(0)
}
process.once('SIGTERM', () => void shutDown('SIGTERM'))
process.once('SIGINT', () => void shutDown('SIGINT'))

// The API by itself, on a port of its own: for a deployment apart from the pages.
import { listen } from 'hinojs/node'
import { startTracker } from './index.js'

await listen(await startTracker(), { port: Number(process.env.PORT ?? 4000) })

import { createWorker } from 'hinojs/cloudflare'
import { socketObject } from 'hinojs/cloudflare/objects'
import { options } from './app.js'

// The classes of the two Durable Objects of wrangler.jsonc.
export { HinoStore } from 'hinojs/cloudflare/objects'

const worker = createWorker(options)
export default worker
export class HinoSockets extends socketObject(worker) {}

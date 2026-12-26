// The process that runs one app of an answer, inside the container. Frames are lines of JSON on
// stdin and stdout. What the answer prints goes to stderr, which the host reads as the app's log.
import { createInterface } from 'node:readline'
import { serve } from './guest.js'

const write = process.stdout.write.bind(process.stdout)
process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write
const input = createInterface({ input: process.stdin })
// The host is done with this app.
input.on('close', () => process.exit(0))

const answer = '/app/out/app.js'
serve(() => import(answer), {
  send: (frame) => void write(`${JSON.stringify(frame)}\n`),
  receive: (take) => void input.on('line', (line) => take(JSON.parse(line))),
})

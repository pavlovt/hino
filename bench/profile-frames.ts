// Lists every frame of one package in a CPU profile, the most time of its own first:
//
//   pnpm exec tsx bench/profile-frames.ts <file.cpuprofile> <package>
//
// The package is its name in `node_modules` (`hono`, `@hono/node-server`, `zod`), or `hinojs`,
// which is also a `src/` or `dist/` outside `node_modules`, or `node` for Node's own modules.
// A share is of the time in which the process did something. A built-in of V8, such as
// `JSON.stringify`, has no file and counts for the package that called it.
// Lines are those of the code that ran: of TypeScript run by `tsx`, they say nothing.
import { readFileSync } from 'node:fs'
import { type CpuProfile, type Groups, sharesOf } from './load/profile.js'

const [file, name] = process.argv.slice(2).filter((arg) => arg !== '--')
if (!file || !name) {
  console.error('Usage: tsx bench/profile-frames.ts <file.cpuprofile> <package>')
  process.exit(1)
}

// Not the `src/` of the benchmarks and the examples, which are applications.
const HINO: Groups = [
  { name: 'hinojs', path: /^(?!.*\/(bench|examples)\/).*\/(src|dist)\//, packages: /^hinojs$/ },
]

const profile = JSON.parse(readFileSync(file, 'utf8')) as CpuProfile
const { groups, functions } = sharesOf(profile, HINO, Number.POSITIVE_INFINITY)
const frames = functions.filter((frame) => frame.group === name)

const percent = (share: number) => `${share.toFixed(2)}%`.padStart(7)
const total = groups.find((group) => group.name === name)
if (!total) {
  console.error(
    `No time in ${name}. The profile has: ${groups.map((group) => group.name).join(', ') || 'nothing'}`,
  )
  process.exit(1)
}
console.log(`${name}: ${total.share.toFixed(2)}% of the time, in ${frames.length} frames\n`)
for (const frame of frames) console.log(`${percent(frame.share)}  ${frame.name}  ${frame.at}`)

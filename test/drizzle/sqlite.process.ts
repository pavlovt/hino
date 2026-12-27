// A process of its own beside the one of sqlite.test.ts, on the same file:
//   node --import tsx test/drizzle/sqlite.process.ts <driver> <file> <first id>
// It does what `mixed()` says, and writes how it went as JSON.
import { createApp } from '../../src/index.js'
import { type Driver, open } from './sqlite.connect.js'
import { mixed, setUp } from './sqlite.shared.js'

const [driver, path, first] = process.argv.slice(2) as [Driver, string, string]
const { Database, Tags } = setUp(() => open(driver, path))
const app = await createApp({ providers: [Database, Tags], logger: false })
process.stdout.write('ready\n')
const done = await mixed(app.get(Tags), Number(first))
await app.close()
process.stdout.write(`${JSON.stringify(done)}\n`)

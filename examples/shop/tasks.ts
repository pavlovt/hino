// npx tsx tasks.ts seed
import { runCommands } from 'hinojs/tasks'
import { fromEnvironment } from './adapters.js'
import { options } from './app.js'
import { commands } from './commands.js'

// Without it the task would fill a database in its own memory, and end with it.
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL: a task works on the database of the shop.')
await runCommands(options(await fromEnvironment()), commands)

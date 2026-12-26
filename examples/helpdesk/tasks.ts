// npx tsx tasks.ts add-user --staff sam@example.com Sam
import { runCommands } from 'hinojs/tasks'
import { fromEnvironment } from './adapters.js'
import { options } from './app.js'
import { commands } from './commands.js'

// Without it the task would fill a database in its own memory, and end with it.
if (!process.env.DATABASE_URL)
  throw new Error('Set DATABASE_URL: a task works on the database of the helpdesk.')
await runCommands(options(await fromEnvironment()), commands)

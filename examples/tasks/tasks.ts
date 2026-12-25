// npx tsx examples/tasks/tasks.ts seed --count 5 example.org
import { runCommands } from 'hinojs/tasks'
import { options } from './app.js'
import { commands } from './commands.js'

await runCommands(options, commands)

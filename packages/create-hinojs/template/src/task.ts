// Commands that run with the app's services and without the server: seeds, backfills, repairs.
//   pnpm task hello --name Ada
//   pnpm task console
// With npm the arguments go after `--`: npm run task -- hello --name Ada
import { inject } from 'hinojs'
import { command, consoleCommand, runCommands } from 'hinojs/tasks'
import { z } from 'zod'
import { options } from './app.js'
import { GreetingService } from './greeting.service.js'

await runCommands(options, {
  hello: command({
    description: 'Greets someone',
    options: { name: { type: 'string' } },
    args: z.object({ name: z.string().default('world') }),
    run({ name }) {
      console.log(inject(GreetingService).greet(name).message)
    },
  }),
  console: consoleCommand,
})

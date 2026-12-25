import { inject } from 'hinojs'
import { EventBus } from 'hinojs/events'
import { command, consoleCommand } from 'hinojs/tasks'
import { z } from 'zod'
import { Users } from './app.js'

export const commands = {
  seed: command({
    description: 'Adds users to try the app with',
    options: { count: { type: 'string' }, dry: { type: 'boolean' } },
    positionals: ['domain'],
    args: z.object({
      count: z.coerce.number().int().positive().default(3),
      dry: z.boolean().default(false),
      domain: z.string().default('example.com'),
    }),
    async run({ count, dry, domain }, { signal }) {
      // Before the first await, as in a factory.
      const users = inject(Users)
      const bus = inject(EventBus)
      for (let n = 1; n <= count; n++) {
        signal.throwIfAborted()
        const email = `user${n}@${domain}`
        if (!dry) await bus.emit('user.added', await users.add(email))
        console.log(email)
      }
      return count
    },
  }),
  console: consoleCommand,
}

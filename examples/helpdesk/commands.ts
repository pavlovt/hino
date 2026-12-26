import { randomBytes } from 'node:crypto'
import { inject } from 'hinojs'
import { command } from 'hinojs/tasks'
import { z } from 'zod'
import { AccountService } from './accounts/accounts.service.js'
import { SessionService } from './accounts/sessions.service.js'

export const commands = {
  'add-user': command({
    description: 'Adds an account and prints its password, once',
    options: { staff: { type: 'boolean' } },
    positionals: ['email', 'name'],
    args: z.object({ email: z.email(), name: z.string().min(1), staff: z.boolean().default(false) }),
    async run({ email, name, staff }) {
      const password = randomBytes(12).toString('base64url')
      await inject(AccountService).add({ email, name, role: staff ? 'staff' : 'customer' }, password)
      console.log(password)
      return password
    },
  }),
  'set-role': command({
    description: 'Makes a customer one of the staff, or the other way round, from this moment on',
    positionals: ['email', 'role'],
    args: z.object({ email: z.email(), role: z.enum(['customer', 'staff']) }),
    async run({ email, role }) {
      const sessions = inject(SessionService) // before the first `await`
      const { id } = await inject(AccountService).findOrThrow({ where: { email } })
      await sessions.changeRole(id, role)
    },
  }),
}

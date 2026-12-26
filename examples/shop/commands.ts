import { inject, NotFoundException } from 'hinojs'
import { command, consoleCommand } from 'hinojs/tasks'
import { z } from 'zod'
import { AccountService } from './accounts/accounts.service.js'
import { ProductService } from './products/products.service.js'
import { seedProducts } from './seed.js'

export const commands = {
  seed: command({
    description: 'Adds a few products to try the shop with',
    async run() {
      console.log(`${await seedProducts(inject(ProductService))} products`)
    },
  }),
  // The first admin. There is no route that makes one.
  'make-admin': command({
    description: 'Gives an account the role admin, from its next sign-in on',
    positionals: ['email'],
    args: z.object({ email: z.string().toLowerCase() }),
    async run({ email }) {
      const changed = await inject(AccountService).updateMany({ email }, { role: 'admin' })
      if (changed === 0) throw new NotFoundException('No account with this email')
    },
  }),
  console: consoleCommand,
}

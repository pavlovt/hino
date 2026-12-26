import { randomBytes } from 'node:crypto'
import { listen } from 'hinojs/node'
import { AccountService } from './accounts/accounts.service.js'
import { fromEnvironment } from './adapters.js'
import { buildApp } from './app.js'
import { TicketService } from './tickets/tickets.service.js'

const adapters = await fromEnvironment()
const { env } = adapters
const app = await buildApp(adapters)

if (!env.DATABASE_URL) {
  // The database is new and in memory, so there are two people and a ticket to look at.
  const accounts = app.get(AccountService)
  const password = randomBytes(9).toString('base64url')
  const ada = await accounts.add({ email: 'ada@example.com', name: 'Ada', role: 'customer' }, password)
  await accounts.add({ email: 'staff@example.com', name: 'Sam', role: 'staff' }, password)
  await app.get(TicketService).open({ userId: ada.id, subject: 'The printer is on fire', text: 'What now?' })
  console.log(`Try it: ${env.ORIGIN}, as ada@example.com or staff@example.com with ${password}`)
}

await listen(app, {
  port: env.PORT,
  hostname: env.NODE_ENV === 'production' ? '0.0.0.0' : 'localhost',
  // Time for the load balancer to see that /health/ready says no, before connections are refused.
  shutdownDelay: env.NODE_ENV === 'production' ? 5_000 : 0,
})

// The helpdesk for a test: PostgreSQL in memory, no server and no network. Real sessions, so the
// tests go the way of a browser or an agent. Each call is a new one with an empty database.
import { parseConfig } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import { factory } from 'hinojs/drizzle/factory'
import { memoryStorage } from 'hinojs/storage'
import { createTestApp } from 'hinojs/testing'
import { SessionService } from './accounts/sessions.service.js'
import { options } from './app.js'
import { environment } from './config.js'
import { Database, migrations } from './database.js'
import { users } from './schema.js'
import { TicketService } from './tickets/tickets.service.js'

const env = parseConfig(environment, { source: () => ({ NODE_ENV: 'test' }) })
const userFactory = factory(users, (n) => ({
  email: `user${n}@example.com`,
  name: `User ${n}`,
  passwordHash: 'none',
}))

export type Person = Awaited<ReturnType<Awaited<ReturnType<typeof testHelpdesk>>['person']>>

export async function testHelpdesk() {
  const app = await createTestApp({
    ...options({ env, files: memoryStorage(), providers: [] }),
    overrides: [await memoryDatabase(Database, { migrations })],
  })
  const { db } = app.get(Database)
  return {
    app,
    db,
    async person(values: Parameters<typeof userFactory.create>[1] = {}) {
      const user = await userFactory.create(db, values)
      const sessions = app.get(SessionService)
      return {
        ...user,
        /** As a browser, and as an agent that has a token of the same person. */
        browser: { cookie: `helpdesk_session=${await sessions.start(user.id, 'browser')}` },
        agent: { authorization: `Bearer ${await sessions.start(user.id, 'agent')}` },
      }
    },
    ticket: (userId: string, subject = 'It does not print') =>
      app.get(TicketService).open({ userId, subject, text: 'Please help' }),
    page: async (path: string, headers: Record<string, string>) => {
      const response = await app.request(path, { headers: { accept: 'text/html', ...headers } })
      return { status: response.status, html: await response.text(), headers: response.headers }
    },
    /** A form as a browser sends it, with the `Origin` of the page it is on. */
    form(path: string, headers: Record<string, string>, fields: Record<string, string | File> = {}) {
      const body = new FormData()
      for (const [name, value] of Object.entries(fields)) body.append(name, value)
      return app.request(path, { method: 'POST', headers: { origin: env.ORIGIN, ...headers }, body })
    },
  }
}

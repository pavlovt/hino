// Two instances of the helpdesk on one PostgreSQL and one Redis: what is done on one is seen on the
// other, and a job runs on one of them.
// Needs servers: POSTGRES_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres REDIS_URL=redis://127.0.0.1:6379
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { type App, createApp, parseConfig } from 'hinojs'
import { memoryStorage } from 'hinojs/storage'
import { connect } from 'hinojs/testing'
import { Redis } from 'ioredis'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { SessionService } from './accounts/sessions.service.js'
import { options } from './app.js'
import { environment } from './config.js'
import { Database, migrations } from './database.js'
import { users } from './schema.js'
import { StaleTickets } from './tickets/stale.js'
import { TicketService } from './tickets/tickets.service.js'

const { POSTGRES_URL, REDIS_URL } = process.env

describe.skipIf(!POSTGRES_URL || !REDIS_URL)(
  'two helpdesks on one PostgreSQL and one Redis',
  { timeout: 120_000 },
  () => {
    const name = `helpdesk_${randomUUID().replaceAll('-', '')}`
    const url = new URL(POSTGRES_URL ?? 'postgres://localhost')
    url.pathname = `/${name}`
    const env = parseConfig(environment, {
      source: () => ({ NODE_ENV: 'test', DATABASE_URL: url.href, REDIS_URL }),
    })
    const logged: string[] = []
    const desks: App[] = []

    const administer = async (statement: string) => {
      const admin = new Client(POSTGRES_URL)
      await admin.connect()
      await admin.query(statement).finally(() => admin.end())
    }

    beforeAll(async () => {
      await administer(`create database ${name}`)
      const db = drizzle(url.href)
      await migrate(db, { migrationsFolder: migrations })
      await db.$client.end()
      for (let n = 0; n < 2; n++) {
        desks.push(
          await createApp({
            ...options({ env, redis: new Redis(REDIS_URL!), files: memoryStorage(), providers: [] }),
            accessLog: false,
            logger: {
              debug() {},
              info: (message: string) => void logged.push(message),
              warn: (message: string) => void logged.push(message),
              error: (message: string) => void logged.push(message),
            },
          }),
        )
      }
    }, 60_000)

    afterAll(async () => {
      for (const desk of desks) await desk.close()
      await administer(`drop database ${name} with (force)`)
    }, 60_000)

    async function staff() {
      const [user] = await desks[0]!
        .get(Database)
        .db.insert(users)
        .values({ email: `${randomUUID()}@example.com`, name: 'Sam', passwordHash: 'none', role: 'staff' })
        .returning()
      const cookie = `helpdesk_session=${await desks[0]!.get(SessionService).start(user!.id, 'browser')}`
      return { ...user!, headers: { cookie } }
    }

    test('a comment on one instance reaches the socket and the feed of the other, once', async () => {
      const [here, there] = [desks[0]!, desks[1]!]
      const sam = await staff()
      const ticket = await here.get(TicketService).open({ userId: sam.id, subject: 'Printer', text: 'Help' })
      const page = await connect(there, `/tickets/${ticket.id}/live`, { headers: sam.headers })
      await page.next('state')
      const stop = new AbortController()
      const feed = await there.request('/api/feed', { headers: sam.headers, signal: stop.signal })
      expect(feed.status).toBe(200)
      let read = ''
      const reading = (async () => {
        for await (const bytes of feed.body!) read += new TextDecoder().decode(bytes as Uint8Array)
      })().catch(() => {})

      const body = new FormData()
      body.set('text', 'Still on fire')
      const answer = await here.request(`/tickets/${ticket.id}/comments`, {
        method: 'POST',
        headers: { ...sam.headers, origin: env.ORIGIN },
        body,
      })
      expect(answer.status).toBeLessThan(400)
      expect((await page.next('comment')).data).toMatchObject({ text: 'Still on fire' })
      await vi.waitFor(() => expect(read).toContain('"commented"'), { timeout: 10_000 })

      // Time for a second one, if there were one.
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      expect(page.messages.filter(({ event }) => event === 'comment')).toHaveLength(1)
      expect(read.split('"commented"')).toHaveLength(2)
      stop.abort()
      await reading
      page.close()
    })

    test('a role that changes on one instance closes the sockets of the other', async () => {
      const sam = await staff()
      const ticket = await desks[0]!
        .get(TicketService)
        .open({ userId: sam.id, subject: 'Mine', text: 'Help' })
      const page = await connect(desks[1]!, `/tickets/${ticket.id}/live`, { headers: sam.headers })
      await page.next('state')
      await desks[0]!.get(SessionService).changeRole(sam.id, 'customer')
      expect((await page.closed).code).toBe(4401)
    })

    test('the job for old tickets, started on both at once, writes each notice once', async () => {
      const [sam, ada] = [await staff(), await staff()]
      const tickets = desks[0]!.get(TicketService)
      const made = await Promise.all(
        Array.from({ length: 10 }, () => tickets.open({ userId: ada.id, subject: 'Old', text: 'Help' })),
      )
      const ids = made.map(({ id }) => id)
      for (const id of ids) await tickets.comment(id, { userId: sam.id, text: 'Try this' })
      const { $client } = desks[0]!.get(Database).db as unknown as { $client: Client }
      await $client.query(`update tickets set updated_at = now() - interval '15 days' where id = any($1)`, [
        ids,
      ])
      logged.length = 0
      await Promise.all(desks.map((desk) => desk.get(StaleTickets).close()))
      const { rows } = await $client.query(
        `select ticket_id, count(*)::int as n from comments where ticket_id = any($1) group by ticket_id`,
        [ids],
      )
      // What the customer wrote, the answer, and one notice.
      expect(rows.map(({ n }) => n)).toEqual(Array(10).fill(3))
      expect(await tickets.findMany({ where: { id: { in: ids }, status: 'closed' } })).toHaveLength(10)
    })
  },
)

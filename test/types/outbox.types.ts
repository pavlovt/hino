// The outbox has the types of the queue and the events it writes for.
import { drizzle } from 'drizzle-orm/node-postgres'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { type DatabaseService, type Db, defineDatabase } from '../../src/drizzle/index.js'
import { nodeSqlite } from '../../src/drizzle/node-sqlite.js'
import { defineDatabase as onSqlite } from '../../src/drizzle/sqlite.js'
import { createEvent, type EventBus, type EventMessage, OnEvent } from '../../src/events/index.js'
import { Injectable, inject } from '../../src/index.js'
import { Outbox, outbox, outboxTable, sqliteOutboxTable } from '../../src/outbox/index.js'
import { createQueue } from '../../src/queue/index.js'
import { relations } from '../outbox/fixture.js'
import { relations as sqliteRelations } from '../outbox/sqlite.fixture.js'

const { Database } = defineDatabase(relations, () => drizzle('postgres://localhost/app', { relations }))
const Mails = createQueue('mails', z.object({ to: z.string(), at: z.coerce.date() }))
const Placed = createEvent<{ id: number }>('order.placed')
const Tick = createEvent('tick')

export const plugin = outbox({ database: Database, table: outboxTable() })
// @ts-expect-error another table is not an outbox
outbox({ database: Database, table: pgTable('other', { id: text() }) })
const Sqlite = onSqlite(sqliteRelations, () => nodeSqlite({ relations: sqliteRelations })).Database
export const sqlitePlugin = outbox({ database: Sqlite, table: sqliteOutboxTable(), maxAttempts: 5 })
// @ts-expect-error the table of PostgreSQL
outbox({ database: Sqlite, table: outboxTable() })
// @ts-expect-error the table of SQLite
outbox({ database: Database, table: sqliteOutboxTable() })
// @ts-expect-error the table is needed
outbox({ database: Database })

@Injectable()
export class Writer {
  private outbox = inject(Outbox)

  async write() {
    const job: { id: string } = await this.outbox.add(Mails, { to: 'ada', at: '2026-01-01' }, { delay: 5 })
    // @ts-expect-error the payload is that of the queue
    await this.outbox.add(Mails, { to: 1 })
    // @ts-expect-error no such option
    await this.outbox.add(Mails, { to: 'ada', at: 1 }, { priority: 1 })
    await this.outbox.emit(Placed, { id: 1 })
    await this.outbox.emit(Tick)
    await this.outbox.broadcast('by name', { any: 1 })
    // @ts-expect-error the payload is that of the event
    await this.outbox.emit(Placed, { id: 'x' })
    // @ts-expect-error an event with a payload needs it
    await this.outbox.broadcast(Placed)
    // @ts-expect-error nothing comes back for an event
    const none: { id: string } = await this.outbox.emit(Tick)
    return [job.id, none]
  }

  @OnEvent(Placed)
  withMessage(_order: { id: number }, message?: EventMessage) {
    return message?.id
  }

  // Its own second parameter, as a method has that is also called directly.
  @OnEvent(Placed)
  withItsOwn(_order: { id: number }, force?: boolean) {
    return force
  }

  // @ts-expect-error an event that was not in the outbox has no message
  @OnEvent(Placed)
  withoutQuestion(_order: { id: number }, message: EventMessage) {
    return message.id
  }
}

export function listen(bus: EventBus) {
  bus.on(Placed, (order, message) => [order.id, message?.id])
  bus.on(Placed, (order: { id: number }, force?: boolean) => [order.id, force])
  // @ts-expect-error an event that was not in the outbox has no message
  bus.on(Placed, (_order: { id: number }, message: EventMessage) => message.id)
}

/** An application's own double has the methods it had before the outbox came. */
export class Double implements DatabaseService<typeof relations> {
  declare db: DatabaseService<typeof relations>['db']
  declare root: DatabaseService<typeof relations>['root']
  inTransaction = false
  transaction<T>(fn: (tx: Db<typeof relations>) => Promise<T>) {
    return fn(this.db)
  }
  afterCommit() {}
  checkHealth() {}
  onApplicationShutdown() {}
}

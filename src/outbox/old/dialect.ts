import type { SQL } from 'drizzle-orm'
import type { OutboxCounts } from '../../backlog.js'
import type { DatabaseName } from '../../drizzle/enlist.js'
import type { Db } from '../../drizzle/index.js'
import type { OutboxTable } from '../table.js'

export const KINDS = ['job', 'emit', 'broadcast'] as const
export type OutboxKind = (typeof KINDS)[number]
export type OutboxRow = OutboxTable['$inferSelect']

/** Where the counting for the metrics stops, so that it costs the same however many wait. */
export const COUNTED = 10_000

/** A look for messages that are due. */
export interface Look {
  kind: OutboxKind
  /** The ids that this relay has already. */
  taken: number[]
  /** How many it may take, and how many of them that were tried before. */
  room: number
  half: number
  /** How long they are this relay's alone, in seconds. */
  claim: number
}

/**
 * What the outbox asks of each database in its own SQL. All times are the database's. The types are
 * PostgreSQL's, as inside the repository layer: SQLite's builders have the same methods here.
 */
export interface OutboxSql {
  readonly name: DatabaseName
  readonly now: SQL
  /**
   * When a message that was given up is due, the end of time: no look finds it, also not that of an instance
   * with an older version, and the table needs no column for it.
   */
  readonly never: SQL
  /** So many seconds from now. */
  fromNow(seconds: number | SQL): SQL
  /** Seconds until a message that failed is tried again: more each time, and not the same for all. */
  wait(table: OutboxTable, longest: number): SQL
  /** Takes messages with one statement, so that no transaction stays open and no other relay has them too. */
  claim(db: Db<any>, table: OutboxTable, look: Look): Promise<OutboxRow[]>
  /** The rows of messages that were sent, whoever has them now. */
  sent(table: OutboxTable, rows: OutboxRow[]): SQL
  /** Rows that no other relay has taken since: each taking counts one attempt. */
  ours(table: OutboxTable, rows: OutboxRow[]): SQL
  /** `count(*)` as a number, and the whole seconds since the oldest. */
  waiting(table: OutboxTable): { waiting: SQL<number>; oldest: SQL<number> }
  counts(db: Db<any>, table: OutboxTable): Promise<OutboxCounts[]>
  /**
   * Whether messages can be lost with the table that is in the database: then what is wrong with it. Asked
   * before the first message is taken.
   */
  unsafe?(db: Db<any>, table: OutboxTable): Promise<string | undefined>
}

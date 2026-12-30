import { and, asc, eq, getTableName, inArray, lt, lte, notInArray, type SQL, sql } from 'drizzle-orm'
import type { OutboxCounts } from '../../backlog.js'
import type { Db } from '../../drizzle/sqlite.js'
import { COUNTED, KINDS, type OutboxKind, type OutboxRow, type OutboxSql } from './dialect.js'
import { SQLITE_NOW as NOW } from '../table.js'

/** The last date of JavaScript, for SQLite has no end of time. */
const NEVER = sql`8640000000000000`
const fromNow = (seconds: number | SQL) => sql`${NOW} + cast(${seconds} * 1000 as integer)`
const one = (rows: OutboxRow[], values: (row: OutboxRow) => SQL) =>
  sql`(values ${sql.join(rows.map(values), sql`, `)})`

export const sqlite: OutboxSql = {
  name: 'SQLite',
  now: NOW,
  never: NEVER,
  fromNow,
  wait: ({ attempts }, longest) =>
    sql`min(${longest}, 1 << (min(${attempts}, 10) - 1)) * (0.5 + abs(random() % 1000) / 2000.0)`,

  /** There is one writer at a time, so nobody else can take a row between the look and the update. */
  async claim(db, table, { kind, taken, room, half, claim }) {
    const due = (tried: boolean, limit: number) =>
      db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.kind, kind),
            eq(table.tried, tried),
            lte(table.dueAt, NOW),
            // Its first sending still runs here, or has ended and could not be written down.
            taken.length > 0 ? notInArray(table.id, taken) : undefined,
          ),
        )
        .orderBy(asc(table.dueAt), asc(table.id))
        .limit(limit)
    const both = sql`select id from (${due(true, half)}) union all select id from (${due(false, room)})`
    return db
      .update(table)
      .set({ attempts: sql`${table.attempts} + 1`, tried: true, dueAt: fromNow(claim) })
      .where(sql`${table.id} in (select id from (${both}) limit ${room})`)
      .returning()
  },

  // With the message's own id. A migration that makes the table anew may give an id a second time, and the
  // row that has it now is another message, which nobody has sent.
  sent: (table, rows) =>
    and(
      inArray(
        table.id,
        rows.map(({ id }) => id),
      ),
      sql`(${table.id}, ${table.messageId}) in ${one(rows, (row) => sql`(${row.id}, ${row.messageId})`)}`,
    )!,
  ours: (table, rows) =>
    and(
      inArray(
        table.id,
        rows.map(({ id }) => id),
      ),
      sql`(${table.id}, ${table.messageId}, ${table.attempts}) in ${one(
        rows,
        (row) => sql`(${row.id}, ${row.messageId}, ${row.attempts})`,
      )}`,
    )!,

  waiting: ({ createdAt }) => ({
    waiting: sql`count(*)`.mapWith(Number),
    oldest: sql`(${NOW} - min(${createdAt})) / 1000`.mapWith(Number),
  }),

  async counts(db, table) {
    const { kind, tried, dueAt, createdAt } = table
    const first = (of: OutboxKind, again: boolean) =>
      sql`select * from (select ${kind} as kind, ${again ? createdAt : dueAt} as since from ${table}
        where ${and(eq(kind, of), eq(tried, again), lt(dueAt, NEVER))} order by ${dueAt} limit ${COUNTED})`
    const parts = KINDS.flatMap((of) => [first(of, false), first(of, true)])
    return (db as unknown as Db<any>).all<OutboxCounts>(
      sql`select kind, min(count(*), ${COUNTED}) as waiting, max((${NOW} - min(since)) / 1000.0, 0) as age
        from (${sql.join(parts, sql` union all `)}) group by kind`,
    )
  },

  async unsafe(db, table) {
    const name = getTableName(table)
    const [found] = await (db as unknown as Db<any>).all<{ sql: string }>(
      sql`select sql from sqlite_master where type = 'table' and name = ${name} collate nocase`,
    )
    // As before with a table that is not there: the look for messages says so, and the next one tries again.
    if (!found) throw new Error(`no such table: ${name}`)
    // Outside of names, texts and comments the word can only be that of the primary key.
    const words = found.sql.replace(
      /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\]/g,
      ' ',
    )
    if (/\bautoincrement\b/i.test(words)) return undefined
    return (
      `the id of ${name} is not \`autoincrement\` in the database. SQLite then gives the id of a deleted row to ` +
      'the next one, and a message could be deleted that was never sent. Make the table with a migration from ' +
      'sqliteOutboxTable().'
    )
  },
}

// What the outbox asks of its table, for PostgreSQL and SQLite, over a function that runs one statement.
import type { OutboxCounts } from '../backlog.js'
import { join, quoted, raw, type Run, type Sql, sql } from './sql.js'

export const KINDS = ['job', 'emit', 'broadcast'] as const
export type OutboxKind = (typeof KINDS)[number]

/** A message as a relay has it. */
export interface OutboxRow {
  id: number
  messageId: string
  kind: string
  name: string
  payload: string | null
  options: string
  attempts: number
}
export type NewMessage = Pick<OutboxRow, 'messageId' | 'kind' | 'name' | 'payload' | 'options'>

const COUNTED = 10_000
const BATCH = 1_000

export interface Look {
  kind: OutboxKind
  taken: number[]
  room: number
  half: number
  claim: number
}

/** What differs. */
interface Dialect {
  readonly name: 'PostgreSQL' | 'SQLite'
  readonly now: Sql
  readonly soFar: Sql
  readonly never: Sql
  readonly no: Sql
  readonly yes: Sql
  int(value: number | string): Sql
  big(value: number): Sql
  fromNow(seconds: Sql): Sql
  seconds(value: number): Sql
  wait(longest: number): Sql
  readonly locked: Sql
  among(ids: Sql, room: Sql): Sql
  sent(rows: OutboxRow[]): Sql
  ours(rows: OutboxRow[]): Sql
  /** Seconds since. */
  since(what: Sql): Sql
  least(a: Sql, b: Sql): Sql
  atLeast0(a: Sql): Sql
  oneRow(select: Sql): Sql
}

const NOW = sql`(cast(unixepoch('subsec') * 1000 as integer))`
const both = (rows: OutboxRow[], values: (row: OutboxRow) => Sql) => join(rows.map(values), ', ')

export const dialects: Record<'PostgreSQL' | 'SQLite', Dialect> = {
  PostgreSQL: {
    name: 'PostgreSQL',
    now: sql`clock_timestamp()`,
    soFar: sql`statement_timestamp()`,
    never: sql`'infinity'::timestamptz`,
    no: sql`false`,
    yes: sql`true`,
    int: (value) => sql`${value}::integer`,
    big: (value) => sql`${value}::bigint`,
    seconds: (value) => sql`${value}::float8`,
    fromNow: (seconds) => sql`clock_timestamp() + ${seconds} * interval '1 second'`,
    wait: (longest) =>
      sql`least(${longest}::float8, power(2, least("attempts", 10) - 1)) * (0.5 + random() / 2)`,
    locked: sql` for update skip locked`,
    among: (ids, room) => sql`"id" = any(array(${ids} limit ${room}))`,
    sent: (rows) => sql`"id" in (${both(rows, (row) => sql`${row.id}::bigint`)})`,
    ours: (rows) =>
      sql`("id", "attempts") in (${both(rows, (row) => sql`(${row.id}::bigint, ${row.attempts}::integer)`)})`,
    since: (what) => sql`extract(epoch from clock_timestamp() - ${what})::float8`,
    least: (a, b) => sql`least(${a}, ${b})`,
    atLeast0: (a) => sql`greatest(${a}, 0)`,
    oneRow: (select) => sql`(${select})`,
  },
  SQLite: {
    name: 'SQLite',
    now: NOW,
    soFar: NOW,
    never: sql`8640000000000000`,
    no: sql`0`,
    yes: sql`1`,
    int: (value) => sql`cast(${value} as integer)`,
    big: (value) => sql`cast(${value} as integer)`,
    seconds: (value) => sql`cast(${value} as real)`,
    fromNow: (seconds) => sql`${NOW} + cast(${seconds} * 1000 as integer)`,
    wait: (longest) =>
      sql`min(cast(${longest} as integer), 1 << (min("attempts", 10) - 1)) * (0.5 + abs(random() % 1000) / 2000.0)`,
    locked: raw(''),
    among: (ids, room) => sql`"id" in (select id from (${ids}) limit ${room})`,
    sent: (rows) =>
      sql`"id" in (${both(rows, ({ id }) => sql`cast(${id} as integer)`)}) and ("id", "message_id") in (values ${both(
        rows,
        (row) => sql`(cast(${row.id} as integer), ${row.messageId})`,
      )})`,
    ours: (rows) =>
      sql`"id" in (${both(rows, ({ id }) => sql`cast(${id} as integer)`)}) and ("id", "message_id", "attempts") in (values ${both(
        rows,
        (row) => sql`(cast(${row.id} as integer), ${row.messageId}, cast(${row.attempts} as integer))`,
      )})`,
    since: (what) => sql`(${NOW} - ${what}) / 1000.0`,
    least: (a, b) => sql`min(${a}, ${b})`,
    atLeast0: (a) => sql`max(${a}, 0)`,
    oneRow: (select) => sql`select * from (${select})`,
  },
}

const MESSAGE = raw(`"id", "message_id" as "messageId", "kind", "name", "payload", "options", "attempts"`)
/** Drivers give an `int8` as a text, a number or a bigint. */
const toRow = (row: Record<string, unknown>): OutboxRow =>
  ({ ...row, id: Number(row.id), attempts: Number(row.attempts) }) as unknown as OutboxRow

export type OutboxStore = ReturnType<typeof outboxStore>

/** The questions about one table. `run` is for those outside of a transaction. */
export function outboxStore(dialect: Dialect, name: string, run: Run) {
  const table = quoted(name)
  const isGivenUp = (yes: boolean) => (yes ? sql`"due_at" = ${dialect.never}` : sql`"due_at" < ${dialect.never}`)
  const texts = (list: readonly string[]) =>
    list.length === 0 ? sql`null` : join(
      list.map((text) => sql`${text}`),
      ', ',
    )
  return {
    dialect,
    async claim({ kind, taken, room, half, claim }: Look): Promise<OutboxRow[]> {
      const free =
        taken.length > 0
          ? sql` and "id" not in (${join(
              taken.map((id) => dialect.big(id)),
              ', ',
            )})`
          : raw('')
      const due = (tried: Sql, limit: number) =>
        dialect.oneRow(sql`select "id" from ${table} where "kind" = ${kind} and "tried" = ${tried}
          and "due_at" <= ${dialect.soFar}${free} order by "due_at", "id" limit ${dialect.int(limit)}${dialect.locked}`)
      const set = sql`update ${table} set "attempts" = "attempts" + 1, "tried" = ${dialect.yes},
        "due_at" = ${dialect.fromNow(dialect.seconds(claim))}`
      const [again, fresh] = [due(dialect.yes, half), due(dialect.no, room)]
      const statement =
        dialect.name === 'PostgreSQL'
          ? sql`with "again" as ${again}, "fresh" as ${fresh} ${set} where ${dialect.among(
              sql`select id from again union all select id from fresh`,
              dialect.int(room),
            )} returning ${MESSAGE}`
          : sql`${set} where ${dialect.among(sql`${again} union all ${fresh}`, dialect.int(room))} returning ${MESSAGE}`
      return (await run(statement)).map(toRow)
    },
    async sent(rows: OutboxRow[]): Promise<void> {
      await run(sql`delete from ${table} where ${dialect.sent(rows)}`)
    },
    async giveUp(row: OutboxRow, options: string): Promise<void> {
      await run(sql`update ${table} set "due_at" = ${dialect.never}, "options" = ${options} where ${dialect.ours([row])}`)
    },
    async failed(rows: OutboxRow[], longest: number): Promise<void> {
      await run(sql`update ${table} set "due_at" = ${dialect.fromNow(dialect.wait(longest))} where ${dialect.ours(rows)}`)
    },
    async keep(rows: OutboxRow[], claim: number): Promise<void> {
      await run(sql`update ${table} set "due_at" = ${dialect.fromNow(dialect.seconds(claim))} where ${dialect.ours(rows)}`)
    },
    async waiting(seconds: number): Promise<{ waiting: number; oldest: number }> {
      const [found] = await run(sql`select count(*) as "waiting", ${dialect.since(sql`min("created_at")`)} as "oldest"
        from ${table} where "created_at" <= ${dialect.fromNow(dialect.seconds(-seconds))} and ${isGivenUp(false)}`)
      return { waiting: Number(found?.waiting), oldest: Math.round(Number(found?.oldest)) }
    },
    async counts(): Promise<OutboxCounts[]> {
      const first = (kind: OutboxKind, again: boolean) =>
        dialect.oneRow(sql`select "kind", ${raw(again ? '"created_at"' : '"due_at"')} as "since" from ${table}
          where "kind" = ${kind} and "tried" = ${again ? dialect.yes : dialect.no} and "due_at" < ${dialect.never}
          order by "due_at" limit ${dialect.int(COUNTED)}`)
      const parts = KINDS.flatMap((kind) => [first(kind, false), first(kind, true)])
      const found = await run(sql`select "kind", ${dialect.least(sql`count(*)`, dialect.int(COUNTED))} as "waiting",
        ${dialect.atLeast0(dialect.since(sql`min("since")`))} as "age" from (${join(parts, ' union all ')}) "waiting" group by "kind"`)
      return found.map((row) => ({
        kind: row.kind as OutboxKind,
        waiting: Number(row.waiting),
        age: Number(row.age),
      }))
    },
    async messages(failed: boolean | undefined, within: Run = run): Promise<(OutboxRow & { givenUp: boolean })[]> {
      const where = failed === undefined ? raw('') : sql` where ${isGivenUp(failed)}`
      const found = await within(
        sql`select ${MESSAGE}, ${isGivenUp(true)} as "givenUp" from ${table}${where} order by "id" limit 1000`,
      )
      return found.map((row) => ({ ...toRow(row), givenUp: Boolean(row.givenUp) }))
    },
    /** In the transaction of `within`, or outside of one. */
    async retry(ids: readonly string[] | undefined, within: Run = run): Promise<string[]> {
      const which = ids === undefined ? raw('') : sql` and "message_id" in (${texts(ids)})`
      const found = await within(sql`update ${table} set "attempts" = 0, "due_at" = ${dialect.now}
        where ${isGivenUp(true)}${which} returning "kind"`)
      return found.map(({ kind }) => kind as string)
    },
    async insert(within: Run, rows: NewMessage[]): Promise<void> {
      for (let at = 0; at < rows.length; at += BATCH) {
        const values = rows
          .slice(at, at + BATCH)
          .map((row) => sql`(${row.messageId}, ${row.kind}, ${row.name}, ${row.payload}, ${row.options})`)
        await within(
          sql`insert into ${table} ("message_id", "kind", "name", "payload", "options") values ${join(values, ', ')}`,
        )
      }
    },
    /** The transaction that `within` is in. Outside of one each statement has its own, so {@link insertIn} finds it gone. */
    async transactionId(within: Run): Promise<string> {
      const [found] = await within(sql`select pg_current_xact_id()::text as "id"`)
      return String(found!.id)
    },
    /** False when `within` is not in the transaction `id` any more, or never was in one: then nothing is written. */
    async insertIn(within: Run, id: string, row: NewMessage): Promise<boolean> {
      const written = await within(sql`insert into ${table} ("message_id", "kind", "name", "payload", "options")
        select ${row.messageId}::text, ${row.kind}::text, ${row.name}::text, ${row.payload}::text, ${row.options}::text
        where pg_current_xact_id_if_assigned() = ${id}::xid8 returning "id"`)
      return written.length === 1
    },
    async unsafe(): Promise<string | undefined> {
      if (dialect.name === 'PostgreSQL') return undefined
      const [found] = await run(
        sql`select sql from sqlite_master where type = 'table' and name = ${name} collate nocase`,
      )
      if (!found) throw new Error(`no such table: ${name}`)
      const words = String(found.sql).replace(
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
}

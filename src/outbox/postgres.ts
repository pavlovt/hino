import { and, asc, eq, inArray, lt, lte, notInArray, type SQL, sql } from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/pg-core'
import { COUNTED, type OutboxKind, type OutboxSql } from './dialect.js'

const NEVER = sql`'infinity'::timestamptz`
const fromNow = (seconds: number | SQL) => {
  const given = typeof seconds === 'number' ? sql`${seconds}::float8` : seconds
  return sql`clock_timestamp() + ${given} * interval '1 second'`
}

export const postgres: OutboxSql = {
  name: 'PostgreSQL',
  now: sql`clock_timestamp()`,
  never: NEVER,
  fromNow,
  wait: ({ attempts }, longest) =>
    sql`least(${longest}, power(2, least(${attempts}, 10) - 1)) * (0.5 + random() / 2)`,

  /**
   * `skip locked` passes over what another relay is taking, and a row that was taken since is not due any
   * more when its lock is given.
   */
  async claim(db, table, { kind, taken, room, half, claim }) {
    const due = (tried: boolean, limit: number) =>
      db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.kind, kind),
            eq(table.tried, tried),
            // The same for the whole statement, which clock_timestamp() is not: so the index can use it.
            lte(table.dueAt, sql`statement_timestamp()`),
            // Its first sending still runs here, or has ended and could not be written down.
            taken.length > 0 ? notInArray(table.id, taken) : undefined,
          ),
        )
        .orderBy(asc(table.dueAt), asc(table.id))
        .limit(limit)
        .for('update', { skipLocked: true })
    const again = db.$with('again').as(due(true, half))
    const fresh = db.$with('fresh').as(due(false, room))
    return (
      db
        .with(again, fresh)
        .update(table)
        .set({ attempts: sql`${table.attempts} + 1`, tried: true, dueAt: fromNow(claim) })
        // In this order, and no row of `fresh` is read or locked beyond the limit. An array, so that
        // the rows are found by their key also where a join would read the whole table.
        .where(
          sql`${table.id} = any(array(select id from again union all select id from fresh limit ${room}))`,
        )
        .returning()
    )
  },

  sent: (table, rows) =>
    inArray(
      table.id,
      rows.map(({ id }) => id),
    ),
  ours(table, rows) {
    const pairs = rows.map((row) => sql`(${row.id}::bigint, ${row.attempts}::integer)`)
    return sql`(${table.id}, ${table.attempts}) in (${sql.join(pairs, sql`, `)})`
  },

  waiting: ({ createdAt }) => ({
    waiting: sql<number>`count(*)::int`,
    oldest: sql<number>`extract(epoch from clock_timestamp() - min(${createdAt}))::int`,
  }),

  async counts(db, table) {
    const { kind, tried, dueAt, createdAt } = table
    const first = (of: OutboxKind, again: boolean) =>
      db
        .select({ kind, since: sql<Date>`${again ? createdAt : dueAt}`.as('since') })
        .from(table)
        .where(and(eq(kind, of), eq(tried, again), lt(dueAt, NEVER)))
        .orderBy(asc(dueAt))
        .limit(COUNTED)
    const waiting = unionAll(
      first('job', false),
      first('job', true),
      first('emit', false),
      first('emit', true),
      first('broadcast', false),
      first('broadcast', true),
    ).as('waiting')
    return db
      .select({
        kind: waiting.kind,
        waiting: sql<number>`least(count(*), ${COUNTED})::int`,
        age: sql<number>`greatest(extract(epoch from clock_timestamp() - min(${waiting.since})), 0)::float8`,
      })
      .from(waiting)
      .groupBy(waiting.kind)
  },
}

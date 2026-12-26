import { AsyncResource } from 'node:async_hooks'
import { and, asc, eq, inArray, lte, notInArray, type SQL, sql } from 'drizzle-orm'
import type { Db } from '../drizzle/index.js'
import { bare } from '../error-for-log.js'
import type { LogFields, Logger } from '../logger.js'
import type { OutboxTable } from './table.js'

export type OutboxKind = 'job' | 'emit' | 'broadcast'
export type OutboxRow = OutboxTable['$inferSelect']

/** How often the table is read for what no commit here announced, in milliseconds. */
const POLL = 5_000
/** How long a taken message is this relay's alone, in seconds. After that its process counts as dead. */
const CLAIM = 60
/** How many messages of one kind are on their way at once. */
const ROOM = 100
/** The longest wait before a message that failed is tried again, in seconds. */
const LONGEST_WAIT = 60
/** The same trouble is logged once in this time, and a message that waits longer is trouble. */
const QUIET = 60_000
/** How long closing waits for what is on its way. */
const DRAIN = 5_000

/** A message that this relay has taken. */
interface Taken {
  readonly row: OutboxRow
  readonly since: number
  /** It is known what became of it, or it took too long. */
  ended: boolean
}

/** One kind of message. Each has its own, so that a queue that is down does not hold up the events. */
interface Lane {
  readonly kind: OutboxKind
  readonly deliver: (row: OutboxRow) => Promise<void>
  /** Taken by this relay, until the table says what became of it. */
  readonly taken: Map<number, Taken>
  /** Deliveries that run. */
  readonly running: Set<Promise<void>>
  pumping: Promise<void> | undefined
  /** Asked for while it was pumping. */
  again: boolean
  /** The last look did not take all there was. */
  more: boolean
}

interface Outcome {
  readonly lane: Lane
  readonly entry: Taken
  readonly sent: boolean
}

/**
 * Sends the messages of the table. A message is taken with one statement, which moves its
 * `dueAt` on, sent with no transaction open, and then deleted. So several relays share a table,
 * and what a dead one had taken becomes due by itself. All times are the database's.
 */
export class Relay {
  readonly #db: Db<any>
  readonly #table: OutboxTable
  readonly #logger: Logger
  readonly #lanes: Lane[]
  /** The relay is not a part of the request whose commit woke it. */
  readonly #scope = new AsyncResource('hino.outbox')
  readonly #logged = new Map<string, { at: number; left: number }>()
  #outcomes: Outcome[] = []
  #settling: Promise<void> | undefined
  #polling: Promise<void> | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #reported = 0
  #started = false
  #closing = false
  #stopped = false
  #idle: Array<() => void> = []

  constructor(
    db: Db<any>,
    table: OutboxTable,
    logger: Logger,
    deliver: Partial<Record<OutboxKind, (row: OutboxRow) => Promise<void>>>,
  ) {
    this.#db = db
    this.#table = table
    this.#logger = logger
    this.#lanes = Object.entries(deliver).map(([kind, send]) => ({
      kind: kind as OutboxKind,
      deliver: send,
      taken: new Map(),
      running: new Set(),
      pumping: undefined,
      again: false,
      more: false,
    }))
  }

  /** Starts to look at the table by itself. */
  start(): void {
    this.#started = true
    this.#reported = performance.now()
    this.#scope.runInAsyncScope(() => this.#poll())
  }

  /** Something of this kind was committed. Does not wait for anything. */
  wake(kind: OutboxKind): void {
    for (const lane of this.#lanes) {
      if (lane.kind === kind) this.#scope.runInAsyncScope(() => this.#pump(lane))
    }
  }

  /** Sends what is due, and resolves when each message has been tried. */
  flush(): Promise<void> {
    this.#scope.runInAsyncScope(() => {
      for (const lane of this.#lanes) this.#pump(lane)
    })
    return this.#whenIdle()
  }

  /**
   * Before any plugin stops: one last look, and up to five seconds for what is on its way. Then
   * nothing more is taken, for the queue may be closed next. What is committed from here on is
   * in the table, for another instance or for the next start.
   */
  async drain(): Promise<void> {
    this.#closing = true
    clearTimeout(this.#timer)
    if (this.#started) await atMost(DRAIN, this.flush())
    this.#stopped = true
  }

  /** A listener that still runs is waited for, as the `events()` plugin does it. */
  async stop(): Promise<void> {
    this.#stopped = true
    await Promise.all(this.#lanes.flatMap((lane) => (lane.kind === 'emit' ? [...lane.running] : [])))
    // Queries that run, so that the database is not closed under them.
    await atMost(
      DRAIN,
      Promise.all([this.#settling, this.#polling, ...this.#lanes.map((lane) => lane.pumping)]),
    )
  }

  #poll(): void {
    this.#polling = (async () => {
      for (const lane of this.#lanes) {
        this.#giveUp(lane)
        this.#pump(lane)
      }
      // Outcomes that the database did not take the last time.
      this.#settle()
      try {
        await this.#keep()
        await this.#report()
      } catch (error) {
        this.#trouble('database', 'Outbox: the table cannot be read', error)
      }
      if (!this.#closing) this.#timer = setTimeout(() => this.#poll(), POLL)
    })()
  }

  /** Takes what is due and starts to send it. One at a time for each kind. */
  #pump(lane: Lane): void {
    if (this.#stopped) return
    lane.again = true
    lane.pumping ??= this.#take(lane)
  }

  async #take(lane: Lane): Promise<void> {
    // The caller notes this run first. Nothing waits between the last look at `again` and the
    // end of the run, so a call in the meantime is not lost.
    await undefined
    try {
      while (lane.again && !this.#stopped) {
        lane.again = false
        const room = ROOM - lane.taken.size
        // A single place could not be shared between new messages and tried ones.
        lane.more = room < 2
        if (lane.more) break
        const half = Math.floor(room / 2)
        const rows = await this.#claim(lane, room, half)
        // Closed in the meantime, and the queue with it. The messages are due again after a while.
        if (this.#stopped) break
        lane.more = rows.length === room || rows.filter((row) => row.attempts > 1).length === half
        for (const row of rows) this.#send(lane, row)
      }
    } catch (error) {
      lane.more = false
      this.#trouble('database', 'Outbox: the table cannot be read', error)
    }
    lane.pumping = undefined
    this.#checkIdle()
  }

  /**
   * One statement, so no transaction stays open. `skip locked` passes over what another relay
   * is taking, and a row that was taken since is not due any more when its lock is given. Every
   * row that is there is looked at, whatever its id: one whose transaction committed late is
   * found like any other.
   *
   * Messages that were tried before get up to half of the room, and new ones the rest. So many
   * that always fail do not keep a new one waiting, and a flood of new ones does not keep those
   * waiting that failed once or that a dead relay had. Both are read in the order of the index, so
   * the cost is that of the batch and not of what waits.
   */
  async #claim(lane: Lane, room: number, half: number): Promise<OutboxRow[]> {
    const table = this.#table
    const taken = [...lane.taken.keys()]
    const due = (tried: boolean, limit: number) =>
      this.#db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.kind, lane.kind),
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
    const again = this.#db.$with('again').as(due(true, half))
    const fresh = this.#db.$with('fresh').as(due(false, room))
    const rows: OutboxRow[] = await this.#db
      .with(again, fresh)
      .update(table)
      .set({
        attempts: sql`${table.attempts} + 1`,
        tried: true,
        dueAt: fromNow(sql`${CLAIM}::float8`),
      })
      // In this order, and no row of `fresh` is read or locked beyond the limit. An array, so that
      // the rows are found by their key also where a join would read the whole table.
      .where(sql`${table.id} = any(array(select id from again union all select id from fresh limit ${room}))`)
      .returning()
    return rows.sort((a, b) => a.id - b.id)
  }

  #send(lane: Lane, row: OutboxRow): void {
    const entry: Taken = { row, since: performance.now(), ended: false }
    lane.taken.set(row.id, entry)
    const run = (async () => {
      let sent = true
      try {
        await lane.deliver(row)
      } catch (error) {
        sent = false
        if (!entry.ended) this.#failed(row, error)
      }
      // After it was given up only good news counts: the message need not be sent again.
      if (entry.ended && !sent) return
      entry.ended = true
      this.#outcomes.push({ lane, entry, sent })
      this.#settle()
    })().finally(() => lane.running.delete(run))
    lane.running.add(run)
  }

  /**
   * A queue or a transport that has not answered when the claim ends may never do so, and would hold
   * the place for ever. The message is tried again; its id removes the repeat. A listener is this
   * process's own work and may take longer.
   */
  #giveUp(lane: Lane): void {
    if (lane.kind === 'emit') return
    for (const entry of lane.taken.values()) {
      if (entry.ended || performance.now() - entry.since < CLAIM * 1_000) continue
      entry.ended = true
      this.#failed(entry.row, new Error(`No answer in ${CLAIM} seconds`))
      this.#outcomes.push({ lane, entry, sent: false })
    }
  }

  #failed({ kind, name, messageId: id, attempts: attempt }: OutboxRow, error: unknown): void {
    this.#trouble(kind, 'Outbox: a message could not be sent and will be tried again', error, {
      kind,
      name,
      id,
      attempt,
    })
  }

  /** Writes down what became of the messages: all that have ended since the last time at once. */
  #settle(): void {
    if (this.#outcomes.length > 0) this.#settling ??= this.#write()
  }

  async #write(): Promise<void> {
    await undefined // as in #take
    while (this.#outcomes.length > 0) {
      const outcomes = this.#outcomes
      this.#outcomes = []
      try {
        await this.#note(outcomes)
      } catch (error) {
        // They stay taken, so that this relay does not send them again, and the next look tries.
        this.#outcomes.push(...outcomes)
        this.#trouble('database', 'Outbox: what was sent cannot be deleted yet', error)
        break
      }
      for (const { lane, entry } of outcomes) {
        // Not when it was given up and taken again since.
        if (lane.taken.get(entry.row.id) === entry) lane.taken.delete(entry.row.id)
      }
      for (const lane of this.#lanes) {
        // Not after failures alone: when the queue is down, the rest would only fail too.
        const goes = outcomes.some((outcome) => outcome.lane === lane && outcome.sent)
        if (goes && lane.more && !this.#closing) this.#pump(lane)
      }
    }
    this.#settling = undefined
    this.#checkIdle()
  }

  async #note(outcomes: Outcome[]): Promise<void> {
    const table = this.#table
    const sent = outcomes.filter((outcome) => outcome.sent).map(({ entry }) => entry.row.id)
    const failed = outcomes.filter((outcome) => !outcome.sent).map(({ entry }) => entry.row)
    // Whoever has it now: it is sent.
    if (sent.length > 0) await this.#db.delete(table).where(inArray(table.id, sent))
    if (failed.length === 0) return
    // Longer each time, and not the same for all that failed together.
    const wait = sql`least(${LONGEST_WAIT}, power(2, least(${table.attempts}, 10) - 1)) * (0.5 + random() / 2)`
    await this.#db
      .update(table)
      .set({ dueAt: fromNow(wait) })
      .where(this.#ours(failed))
  }

  /** Rows that no other relay has taken since: each taking counts one attempt. */
  #ours(rows: OutboxRow[]): SQL {
    const pairs = rows.map((row) => sql`(${row.id}::bigint, ${row.attempts}::integer)`)
    return sql`(${this.#table.id}, ${this.#table.attempts}) in (${sql.join(pairs, sql`, `)})`
  }

  /** A listener may take longer than a claim lasts, and its process is alive: the claim goes on. */
  async #keep(): Promise<void> {
    const rows = this.#lanes.flatMap((lane) =>
      lane.kind === 'emit' ? [...lane.taken.values()].map(({ row }) => row) : [],
    )
    if (rows.length === 0) return
    await this.#db
      .update(this.#table)
      .set({ dueAt: fromNow(sql`${CLAIM}::float8`) })
      .where(this.#ours(rows))
  }

  /** Says so when messages stay, whatever the reason is: also one that no error has told. */
  async #report(): Promise<void> {
    if (performance.now() - this.#reported < QUIET) return
    this.#reported = performance.now()
    const { createdAt } = this.#table
    const [found] = await this.#db
      .select({
        waiting: sql<number>`count(*)::int`,
        oldest: sql<number>`extract(epoch from clock_timestamp() - min(${createdAt}))::int`,
      })
      .from(this.#table)
      .where(lte(createdAt, fromNow(sql`${-QUIET / 1000}::float8`)))
    if (!found?.waiting) return
    this.#logger.warn('Outbox: messages are waiting to be sent', {
      waiting: found.waiting,
      oldestSeconds: found.oldest,
    })
  }

  /** Logs, and then counts for a while what it would have logged about the same thing. */
  #trouble(about: string, message: string, error: unknown, fields: LogFields = {}): void {
    const last = this.#logged.get(about)
    if (last && performance.now() - last.at < QUIET) {
      last.left++
      return
    }
    this.#logged.set(about, { at: performance.now(), left: 0 })
    this.#logger.warn(message, {
      ...fields,
      error: bare(error),
      ...(last?.left ? { notLogged: last.left } : {}),
    })
  }

  #isIdle(): boolean {
    return (
      this.#outcomes.length === 0 &&
      !this.#settling &&
      this.#lanes.every((lane) => !lane.pumping && lane.taken.size === 0)
    )
  }

  #checkIdle(): void {
    if (this.#idle.length > 0 && this.#isIdle()) for (const resolve of this.#idle.splice(0)) resolve()
  }

  #whenIdle(): Promise<void> {
    return this.#isIdle() ? Promise.resolve() : new Promise((resolve) => this.#idle.push(resolve))
  }
}

const fromNow = (seconds: SQL) => sql`clock_timestamp() + ${seconds} * interval '1 second'`

async function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms)
    }),
  ])
  clearTimeout(timer)
}

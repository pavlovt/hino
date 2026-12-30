import { AsyncResource } from 'node:async_hooks'
import { and, is, lt, lte, sql } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { OutboxCounts } from '../../backlog.js'
import type { Db } from '../../drizzle/index.js'
import { bare } from '../../error-for-log.js'
import type { LogFields, Logger } from '../../logger.js'
import { KINDS, type OutboxKind, type OutboxRow, type OutboxSql } from './dialect.js'
import { postgres } from './postgres.js'
import { sqlite } from './sqlite.js'
import type { OutboxTable } from '../table.js'

export type { OutboxKind, OutboxRow } from './dialect.js'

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
  /** Why it was not, when that was its last attempt. */
  readonly givenUp?: GivenUp['failed']
}

/** What the `options` of a message that was given up have beside their own. */
export interface GivenUp {
  failed?: { at: string; error: string }
}

export const dialectOf = (table: OutboxTable): OutboxSql => (is(table, SQLiteTable) ? sqlite : postgres)

export const isGivenUp = (dialect: OutboxSql, { dueAt }: OutboxTable, yes = true) =>
  // SQLite answers with 1 or 0.
  (yes ? sql`${dueAt} = ${dialect.never}` : sql`${dueAt} < ${dialect.never}`).mapWith(Boolean)
export const sendAgain = ({ now }: OutboxSql) => ({ attempts: 0, dueAt: now })

/**
 * Sends the messages of the table. A message is taken with one statement, which moves its
 * `dueAt` on, sent with no transaction open, and then deleted. So several relays share a table,
 * and what a dead one had taken becomes due by itself. All times are the database's.
 */
export class Relay {
  readonly #db: Db<any>
  readonly #dialect: OutboxSql
  readonly #table: OutboxTable
  readonly #logger: Logger
  readonly #lanes: Lane[]
  readonly #maxAttempts: number
  readonly #safe: () => Promise<void> | undefined
  /** The relay is not a part of the request whose commit woke it. */
  readonly #scope = new AsyncResource('hino.outbox')
  readonly #logged = new Map<string, { at: number; left: number }>()
  #outcomes: Outcome[] = []
  #settling: Promise<void> | undefined
  #polling: Promise<void> | undefined
  #counting: Promise<unknown> | undefined
  #timer: ReturnType<typeof setTimeout> | undefined
  #reported = 0
  #started = false
  #closing = false
  #stopped = false
  /** The database is closed next. */
  #ended = false
  #idle: Waiter[] = []

  constructor(
    db: Db<any>,
    table: OutboxTable,
    logger: Logger,
    deliver: Partial<Record<OutboxKind, (row: OutboxRow) => Promise<void>>>,
    maxAttempts = Number.POSITIVE_INFINITY,
    /** Waited for before each look: rejects for a table in which a message could be lost. */
    safe: () => Promise<void> | undefined = () => undefined,
  ) {
    this.#safe = safe
    this.#dialect = dialectOf(table)
    this.#maxAttempts = maxAttempts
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

  /** Sends what is due, and resolves when each message has been tried. Rejects when the table cannot be read. */
  flush(): Promise<void> {
    // With nothing on its way it would be idle, and resolve as if the table had been looked at.
    if (this.#ended) return Promise.reject(isClosed())
    this.#scope.runInAsyncScope(() => {
      this.#settle()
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
    // A table that cannot be read is in the log, and the app closes all the same.
    if (this.#started)
      await atMost(
        DRAIN,
        this.flush().catch(() => {}),
      )
    this.#stopped = true
  }

  /** A listener that still runs is waited for, as the `events()` plugin does it. */
  async stop(): Promise<void> {
    // `drain()` has not run when the start of the app failed.
    this.#closing = true
    clearTimeout(this.#timer)
    this.#stopped = true
    await Promise.all(this.#lanes.flatMap((lane) => (lane.kind === 'emit' ? [...lane.running] : [])))
    // Queries that run, so that the database is not closed under them.
    const queries = async () => {
      await Promise.all([this.#polling, this.#counting, ...this.#lanes.map((lane) => lane.pumping)])
      // One after the other: a queue may answer while the last outcomes are written.
      while (this.#settling) await this.#settling
    }
    await atMost(DRAIN, queries())
    // A queue may still answer, and the table cannot be told any more: the claim runs out by itself.
    this.#ended = true
    const over = isClosed()
    for (const { reject } of this.#idle.splice(0)) reject(over)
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
      // They hear of it when the other kinds are done: a caller on demand may be ended right after.
      for (const waiter of this.#idle) {
        waiter.failed ??= new Error(
          'hino: flush(): the table could not be read, so not every message was tried. Call it again.',
          { cause: bare(error) },
        )
      }
    }
    lane.pumping = undefined
    this.#checkIdle()
  }

  /**
   * Every row that is there is looked at, whatever its id: one whose transaction committed late is found
   * like any other.
   *
   * Messages that were tried before get up to half of the room, and new ones the rest. So many
   * that always fail do not keep a new one waiting, and a flood of new ones does not keep those
   * waiting that failed once or that a dead relay had. Both are read in the order of the index, so
   * the cost is that of the batch and not of what waits.
   */
  async #claim(lane: Lane, room: number, half: number): Promise<OutboxRow[]> {
    const safe = this.#safe()
    if (safe) await safe
    const taken = [...lane.taken.keys()]
    const rows = await this.#dialect.claim(this.#db, this.#table, {
      kind: lane.kind,
      taken,
      room,
      half,
      claim: CLAIM,
    })
    return rows.sort((a, b) => a.id - b.id)
  }

  #send(lane: Lane, row: OutboxRow): void {
    const entry: Taken = { row, since: performance.now(), ended: false }
    lane.taken.set(row.id, entry)
    const run = (async () => {
      try {
        await lane.deliver(row)
        this.#outcomes.push({ lane, entry, sent: true })
      } catch (error) {
        // After its time was up only good news counts: the message need not be sent again.
        if (entry.ended) return
        this.#failed(lane, entry, error)
      }
      entry.ended = true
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
      this.#failed(lane, entry, new Error(`No answer in ${CLAIM} seconds`))
    }
  }

  #failed(lane: Lane, entry: Taken, error: unknown): void {
    const { kind, name, messageId: id, attempts: attempt } = entry.row
    const fields = { kind, name, id, attempt }
    if (attempt < this.#maxAttempts) {
      this.#outcomes.push({ lane, entry, sent: false })
      this.#trouble(kind, 'Outbox: a message could not be sent and will be tried again', error, fields)
      return
    }
    const why = String(bare(error)).slice(0, 1_000)
    this.#outcomes.push({
      lane,
      entry,
      sent: false,
      givenUp: { at: new Date().toISOString(), error: why },
    })
    this.#logger.error('Outbox: a message was given up. Outbox.retry() sends it again', {
      ...fields,
      error: bare(error),
    })
  }

  /** Writes down what became of the messages: all that have ended since the last time at once. */
  #settle(): void {
    if (this.#outcomes.length > 0 && !this.#ended) this.#settling ??= this.#write()
  }

  async #write(): Promise<void> {
    await undefined // as in #take
    while (this.#outcomes.length > 0 && !this.#ended) {
      const outcomes = this.#outcomes
      this.#outcomes = []
      try {
        await this.#note(outcomes)
      } catch (error) {
        // They stay taken, so that this relay does not send them again, and the next look tries.
        this.#outcomes.push(...outcomes)
        this.#trouble('database', 'Outbox: what was sent cannot be deleted yet', error)
        // No next look comes by itself in a relay that was not started: whoever waits has to know.
        if (!this.#started) {
          const cause = bare(error)
          for (const { reject } of this.#idle.splice(0)) {
            reject(
              new Error('hino: flush(): the table could not be told what was sent. Call it again.', {
                cause,
              }),
            )
          }
        }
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
    const sent = outcomes.filter((outcome) => outcome.sent).map(({ entry }) => entry.row)
    const failed = outcomes.filter(({ sent, givenUp }) => !sent && !givenUp).map(({ entry }) => entry.row)
    // Whoever has it now: it is sent.
    if (sent.length > 0) await this.#db.delete(table).where(this.#dialect.sent(table, sent))
    for (const { entry, givenUp } of outcomes) {
      if (!givenUp) continue
      const options = JSON.stringify({ ...JSON.parse(entry.row.options), failed: givenUp })
      await this.#db
        .update(table)
        .set({ dueAt: this.#dialect.never, options })
        .where(this.#dialect.ours(table, [entry.row]))
    }
    if (failed.length === 0) return
    await this.#db
      .update(table)
      .set({ dueAt: this.#dialect.fromNow(this.#dialect.wait(table, LONGEST_WAIT)) })
      .where(this.#dialect.ours(table, failed))
  }

  /** A listener may take longer than a claim lasts, and its process is alive: the claim goes on. */
  async #keep(): Promise<void> {
    const rows = this.#lanes.flatMap((lane) =>
      lane.kind === 'emit' ? [...lane.taken.values()].map(({ row }) => row) : [],
    )
    if (rows.length === 0) return
    await this.#db
      .update(this.#table)
      .set({ dueAt: this.#dialect.fromNow(CLAIM) })
      .where(this.#dialect.ours(this.#table, rows))
  }

  /** Says so when messages stay, whatever the reason is: also one that no error has told. */
  async #report(): Promise<void> {
    if (performance.now() - this.#reported < QUIET) return
    this.#reported = performance.now()
    const { createdAt, dueAt } = this.#table
    const [found] = await this.#db
      .select(this.#dialect.waiting(this.#table))
      .from(this.#table)
      // Those that were given up wait for a person, and the log said so then.
      .where(and(lte(createdAt, this.#dialect.fromNow(-QUIET / 1000)), lt(dueAt, this.#dialect.never)))
    if (!found?.waiting) return
    this.#logger.warn('Outbox: messages are waiting to be sent', {
      waiting: found.waiting,
      oldestSeconds: found.oldest,
    })
  }

  /**
   * What waits, for the metrics. What was given up does not. Reads at most COUNTED new and as many tried rows
   * of each kind, in the order of the index. A new row is due since it was written, so the first one is the
   * oldest of all. Of tried ones the oldest is found among those that are read: with more of them it may be
   * older still.
   */
  async counts(): Promise<OutboxCounts[]> {
    const counting = this.#dialect.counts(this.#db, this.#table)
    // Closing waits for it, and only the caller hears of an error.
    this.#counting = counting.catch(() => {})
    const found = await counting
    return KINDS.map((kind) => found.find((row) => row.kind === kind) ?? { kind, waiting: 0, age: 0 })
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
    if (this.#idle.length === 0 || !this.#isIdle()) return
    for (const { resolve, reject, failed } of this.#idle.splice(0)) {
      if (failed) reject(failed)
      else resolve()
    }
  }

  #whenIdle(): Promise<void> {
    if (this.#isIdle()) return Promise.resolve()
    if (this.#ended) return Promise.reject(isClosed())
    return new Promise((resolve, reject) => this.#idle.push({ resolve, reject }))
  }
}

/** A caller of `flush()`. */
interface Waiter {
  resolve: () => void
  reject: (error: unknown) => void
  /** Why not every message was tried. */
  failed?: Error
}

const isClosed = () =>
  new Error('hino: flush(): the app is closed. What is not sent is in the table, for the next start.')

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

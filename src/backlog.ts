import type { QueueCounts } from './queue/index.js'

/** What waits in the outbox, for one kind of message. */
export interface OutboxCounts {
  kind: string
  /** Not sent yet, also what is on its way. It stops at a limit. */
  waiting: number
  /** Seconds since the oldest of them was written, 0 when none waits. */
  age: number
}

/**
 * Work that waits in a store outside of the process. A plugin lists what it has in
 * `App._backlogs` while the app serves. `otel()` reads it for each export of the metrics; without
 * it nobody does, so a listed one costs nothing.
 */
export type Backlog =
  | { kind: 'queue'; name: string; system: string; read(): Promise<QueueCounts> }
  | { kind: 'outbox'; read(): Promise<OutboxCounts[]> }

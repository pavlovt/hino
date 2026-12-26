/**
 * BullMQ keeps a job under the queue's own prefix, and these names beside it. A job with such an id
 * takes the place of the list or the stream, and the queue stops.
 */
const OWN_KEYS = new Set(
  (
    'active wait waiting-children paused id delayed prioritized stalled-check completed failed stalled ' +
    'repeat limiter meta events pc marker de'
  ).split(' '),
)

/**
 * Throws for a queue name or a job id that BullMQ refuses. The queue in memory has the same check
 * for the outbox, so that a test finds what would fail in production, after the commit.
 */
export function checkJobId(queue: string, id: string | undefined): void {
  if (queue === '' || queue.includes(':')) {
    throw new Error(`hino: the queue name '${queue}' is empty or has a colon, which BullMQ refuses.`)
  }
  if (id === undefined) return
  // BullMQ keeps an id with exactly two colons, for its own old repeatable jobs.
  if (
    id === '' ||
    String(Number.parseInt(id, 10)) === id ||
    (id.includes(':') && id.split(':').length !== 3)
  ) {
    throw new Error(
      `hino: the job id '${id}' for queue ${queue} is empty, a number or has a colon, which BullMQ refuses. ` +
        `Write it like 'order-42'.`,
    )
  }
  if (OWN_KEYS.has(id)) {
    throw new Error(
      `hino: the job id '${id}' for queue ${queue} is the name of a key of BullMQ. Write it like 'job-${id}'.`,
    )
  }
}

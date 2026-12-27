/** As much as `@hono/node-server` reads of a body that nobody wanted. What has more is broken off. */
export const MOST = 64 * 1024 * 1024

/** What `discard` needs of a `ReadableStreamDefaultReader`. */
export type BodyReader = Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel'>

/**
 * Reads the rest of a request body that is not wanted any more, and keeps nothing of it. Not
 * `reader.cancel()`, and not nothing: on Node the first breaks the connection, and after the
 * second the server closes it half a second after the answer, when a client or a proxy may have
 * sent its next request on it already.
 */
export async function discard(reader: BodyReader): Promise<void> {
  try {
    for (let left = MOST; left > 0; ) {
      const { done, value } = await reader.read()
      if (done) return
      left -= value.byteLength
    }
    await reader.cancel()
  } catch {
    // The connection broke, or the body is over its limit: there is nothing left to read.
  }
}

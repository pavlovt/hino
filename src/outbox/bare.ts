/**
 * Where a message has what the statement was given: Drizzle's `Failed query: … params: …`, and
 * Redis' `unknown command … with args beginning with: …`.
 */
const GIVEN = /\nparams: |,? with args beginning with: /

/**
 * An error for the log: its name, message, code and stack, and the same of its causes. An error of
 * a driver also carries what was sent (`command.args` of ioredis, `params` of Drizzle), and that is
 * the payload, which does not belong in a log.
 */
export function bare(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return typeof error === 'object' ? 'An object that is no Error' : error
  const text = String(error.message)
  const at = text.search(GIVEN)
  const message = at < 0 ? text : text.slice(0, at)
  const copy = new Error(message) as Error & { code?: unknown; errors?: unknown[] }
  copy.name = error.name
  // The stack begins with the message.
  const stack = String(error.stack ?? '')
  copy.stack =
    at < 0 || stack.includes(text) ? stack.replace(text, () => message) : `${error.name}: ${message}`
  const { code, errors } = error as { code?: unknown; errors?: unknown }
  if (typeof code === 'string' || typeof code === 'number') copy.code = code
  if (depth < 5) {
    if (error.cause !== undefined) copy.cause = bare(error.cause, depth + 1)
    if (Array.isArray(errors)) copy.errors = errors.map((one) => bare(one, depth + 1))
  }
  return copy
}

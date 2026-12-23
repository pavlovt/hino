import type { Context } from 'hono'

/** A typed value of the request. See {@link createContextKey}. */
export interface ContextKey<T> {
  /** The name of the Hono variable that holds the value. */
  readonly name: string
  set(c: Context, value: T): void
  /** The value. Throws when nothing has set it for this request. */
  get(c: Context): T
  /** The value, or `undefined` when nothing has set it for this request. */
  find(c: Context): T | undefined
}

/**
 * Creates a typed key for a value that one part of a request sets and another reads:
 * `const CurrentUser = createContextKey<User>('user')`. A guard calls
 * `CurrentUser.set(context.c, user)`, a handler calls `CurrentUser.get(c)`.
 *
 * The value is stored as the Hono variable `name`, so a key also reads what Hono
 * middleware has set: `createContextKey<JwtPayload>('jwtPayload')` after `jwt()`.
 */
export function createContextKey<T>(name: string): ContextKey<T> {
  return {
    name,
    set: (c, value) => c.set(name, value),
    find: (c) => c.get(name) as T | undefined,
    get(c) {
      const value = c.get(name) as T | undefined
      if (value === undefined) {
        throw new Error(
          `hino: the request value "${name}" was read before it was set. The guard or middleware that ` +
            'sets it did not run for this route (a @Public() route skips guards). Use find() where ' +
            'the value may be missing.',
        )
      }
      return value
    },
  }
}

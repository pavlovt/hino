import type { Context } from 'hono'
import type { RequestScope } from '../di/container.js'
import type { Logger } from '../logger.js'

/**
 * Implement on a request-scoped provider to release what it holds when the request is over.
 * `error` is what the handler, a guard or middleware threw; it is `undefined` after a success.
 */
export interface OnRequestEnd {
  onRequestEnd(error?: unknown): void | Promise<void>
}

const scopes = new WeakMap<Context, RequestScope>()

/** The request scope of a context, created on first use. */
export function scopeFor(c: Context): RequestScope {
  let scope = scopes.get(c)
  if (!scope) {
    scope = { context: c, instances: new Map() }
    scopes.set(c, scope)
  }
  return scope
}

function hasHook(instance: unknown): instance is OnRequestEnd {
  return (
    typeof instance === 'object' &&
    instance !== null &&
    typeof (instance as Partial<OnRequestEnd>).onRequestEnd === 'function'
  )
}

async function runHooks(hooks: OnRequestEnd[], error: unknown, logger: Logger): Promise<void> {
  for (const hook of hooks) {
    try {
      await hook.onRequestEnd(error)
    } catch (failure) {
      logger.error(`${hook.constructor?.name || 'anonymous'}.onRequestEnd failed`, { error: failure })
    }
  }
}

/**
 * Calls `onRequestEnd` on the request's instances, last created first, once per request.
 * Returns nothing when there is nothing to wait for, which is the usual case.
 */
export function endRequest(c: Context, error: unknown, logger: Logger): Promise<void> | undefined {
  const scope = scopes.get(c)
  if (!scope || scope.ended) return undefined
  scope.ended = true
  const hooks = [...scope.instances.values()].filter(hasHook).reverse()
  return hooks.length === 0 ? undefined : runHooks(hooks, error, logger)
}

/** Ends the request, then passes `value` on. */
export function settle<T>(c: Context, value: T, error: unknown, logger: Logger): T | Promise<T> {
  const ending = endRequest(c, error, logger)
  return ending ? ending.then(() => value) : value
}

/** Ends the request with `error`, then throws it again. */
export function fail(c: Context, error: unknown, logger: Logger): Promise<never> {
  const ending = endRequest(c, error, logger)
  if (!ending) throw error
  return ending.then(() => {
    throw error
  })
}

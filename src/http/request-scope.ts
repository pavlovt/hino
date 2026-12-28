import type { Context } from 'hono'
import { background } from '../background.js'
import type { RequestScope } from '../di/container.js'
import { hasEverything } from '../di/everything.js'
import { forLog } from '../error-for-log.js'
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

/** @internal */
export function hasHook(instance: unknown): instance is OnRequestEnd {
  return (
    typeof instance === 'object' &&
    instance !== null &&
    typeof (instance as Partial<OnRequestEnd>).onRequestEnd === 'function' &&
    !hasEverything(instance)
  )
}

async function runHooks(hooks: OnRequestEnd[], error: unknown, logger: Logger): Promise<void> {
  for (const hook of hooks) {
    try {
      await hook.onRequestEnd(error)
    } catch (failure) {
      logger.error(`${hook.constructor?.name || 'anonymous'}.onRequestEnd failed`, { error: forLog(failure) })
    }
  }
}

/**
 * Calls `onRequestEnd` on the request's instances, last created first, once per request.
 * Returns nothing when there is nothing to wait for, which is the usual case.
 */
export function endRequest(c: Context, error: unknown, logger: Logger): Promise<void> | undefined {
  const scope = scopes.get(c)
  if (!scope || scope.ended || scope.held) return undefined
  scope.ended = true
  const hooks = [...scope.instances.values()].filter(hasHook).reverse()
  return hooks.length === 0 ? undefined : runHooks(hooks, error, logger)
}

/** Keeps the request open past its response, for a stream. Undo it with {@link releaseRequest}. */
export function holdRequest(c: Context): void {
  scopeFor(c).held = true
}

/** Whether an `@Sse()` stream of the request is open: from its first event on. */
export const isHeld = (c: Context): boolean => scopes.get(c)?.held === true

/** Ends a request that {@link holdRequest} kept open. */
export function releaseRequest(c: Context, error: unknown, logger: Logger): Promise<void> | undefined {
  const scope = scopes.get(c)
  if (scope) scope.held = false
  const ending = endRequest(c, error, logger)
  const released = scope?.released
  if (!released) return ending
  return Promise.resolve(ending).then(() => {
    for (const done of released) tell(done, error, logger)
  })
}

type Done = (error?: unknown) => void | Promise<void>

/** Calls `done`. It cannot fail the request, nor keep the others from being called. */
function tell(done: Done, error: unknown, logger: Logger): void {
  const report = (failure: unknown) =>
    logger.error('A whenRequestEnds callback failed', { error: forLog(failure) })
  try {
    background(Promise.resolve(done(error))).catch(report)
  } catch (failure) {
    report(failure)
  }
}

/** See `App.whenRequestEnds`. Nobody reads the stream of a `HEAD` request, so its end is not waited for. */
export function whenRequestEnds(c: Context, done: Done, logger: Logger): void {
  const scope = scopes.get(c)
  if (!scope?.held || c.req.method === 'HEAD') {
    tell(done, undefined, logger)
    return
  }
  scope.released ??= []
  scope.released.push(done)
}

const renewals = new WeakMap<Context, Array<() => void>>()

/** Calls `run` when the request goes on to its next event: for what keeps rows that would grow old. */
export function onRenew(c: Context, run: () => void): void {
  const runs = renewals.get(c)
  if (runs) runs.push(run)
  else renewals.set(c, [run])
}

/** Between two events of a stream whose request reads for each of them anew. */
export function renewRequest(c: Context): void {
  for (const run of renewals.get(c) ?? []) run()
}

const signals = new WeakMap<Context, AbortSignal>()

/** Gives a request a signal of its own, which `input.signal` then returns. */
export function setRequestSignal(c: Context, signal: AbortSignal): void {
  signals.set(c, signal)
}

/** The signal that says the request should stop: a stream's own, else the request's. */
export function requestSignal(c: Context): AbortSignal {
  return signals.get(c) ?? c.req.raw.signal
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

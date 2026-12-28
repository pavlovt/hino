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
/** The requests that ended before anything asked for their scope: most of them, so they get none for it. */
const endedWithout = new WeakSet<Context>()
/** The requests that the outermost middleware ends, and nothing further in. */
const claimed = new WeakSet<Context>()

/**
 * Leaves the end of the request to the caller, until {@link unclaimRequest}. `false` when it is another's
 * already: that of the app in which this one is mounted.
 */
export function claimRequest(c: Context): boolean {
  if (claimed.has(c)) return false
  claimed.add(c)
  return true
}

export const unclaimRequest = (c: Context): boolean => claimed.delete(c)

/** The request scope of a context, created on first use. */
export function scopeFor(c: Context): RequestScope {
  let scope = scopes.get(c)
  if (!scope) {
    scope = { context: c, instances: new Map(), ended: endedWithout.has(c) }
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
 * Calls `onRequestEnd` on the request's instances, last created first, once per request. After
 * {@link renderFailure} has opened it again, on those that came since.
 * Returns nothing when there is nothing to wait for, which is the usual case. Does nothing while the request
 * is claimed.
 */
export function endRequest(c: Context, error: unknown, logger: Logger): Promise<void> | undefined {
  return claimed.has(c) ? undefined : endNow(c, error, logger)
}

function endNow(c: Context, error: unknown, logger: Logger): Promise<void> | undefined {
  const scope = scopes.get(c)
  if (!scope) {
    endedWithout.add(c)
    return undefined
  }
  if (scope.ended || scope.held) return undefined
  scope.ended = true
  // Each once: a factory may give the instance of another provider.
  const instances = [...new Set(scope.instances.values())]
  const hooks = instances
    .slice(scope.told ?? 0)
    .filter(hasHook)
    .reverse()
  scope.told = instances.length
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
  // Also when it is claimed: the end is that of the stream, with what made it fail.
  const ending = endNow(c, error, logger)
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

/**
 * Renders the answer to `error`. A route without middleware has ended its request before Hono asks for that
 * answer, and `mapError` or a view may still need a provider of the request: it is open again until the answer
 * is built.
 */
export function renderFailure(
  c: Context,
  error: unknown,
  logger: Logger,
  render: () => Response | Promise<Response>,
): Response | Promise<Response> {
  if (!endedWithout.has(c) && !scopes.get(c)?.ended) return render()
  scopeFor(c).ended = false
  let response: Response | Promise<Response>
  try {
    response = render()
  } catch (failure) {
    return fail(c, failure, logger)
  }
  return response instanceof Promise
    ? response.then(
        (built) => settle(c, built, error, logger),
        (failure) => fail(c, failure, logger),
      )
    : settle(c, response, error, logger)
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

import type { Context, MiddlewareHandler, Next } from 'hono'
import type { Container } from '../di/container.js'
import { Scope } from '../di/tokens.js'
import type { Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import { fail, scopeFor, settle } from './request-scope.js'

// biome-ignore lint/suspicious/noConfusingVoidType: middleware that only calls next() returns nothing
type MiddlewareResult = Response | void

/**
 * Middleware as a class, so that it can use `inject()`. Hino creates it the way it creates a
 * guard. Call `next()` to go on, or return a `Response` to answer at once.
 */
export interface Middleware {
  use(c: Context, next: Next): MiddlewareResult | Promise<MiddlewareResult>
}

/** A plain Hono middleware function, or a middleware class (created by hino). */
export type MiddlewareLike = MiddlewareHandler | Class<Middleware>

function isMiddlewareClass(middleware: MiddlewareLike): middleware is Class<Middleware> {
  return typeof (middleware as Class<Middleware>).prototype?.use === 'function'
}

/** Turns a middleware class into a Hono handler. A plain function is returned as it is. */
export function compileMiddleware(middleware: MiddlewareLike, container: Container): MiddlewareHandler {
  if (!isMiddlewareClass(middleware)) return middleware
  container.ensure(middleware)
  if (container.scopeOf(middleware) === Scope.DEFAULT) {
    const instance = container.resolve(middleware)
    return (c, next) => instance.use(c, next) as Promise<MiddlewareResult>
  }
  return (c, next) =>
    container.resolve(middleware, undefined, scopeFor(c)).use(c, next) as Promise<MiddlewareResult>
}

/**
 * Wraps the outermost middleware of a chain, so that the request scope ends after every
 * middleware has finished. It adds one promise continuation, and no layer to the chain.
 */
export function endingRequest(first: MiddlewareHandler, logger: Logger): MiddlewareHandler {
  return (c, next) => {
    let result: MiddlewareResult | Promise<MiddlewareResult>
    try {
      result = first(c, next)
    } catch (error) {
      return fail(c, error, logger)
    }
    // An error thrown further down the chain was already rendered by Hono; it is in `c.error`.
    return result instanceof Promise
      ? result.then(
          (value) => settle(c, value, c.error, logger),
          (error) => fail(c, error, logger),
        )
      : (settle(c, result, c.error, logger) as Promise<MiddlewareResult>)
  }
}

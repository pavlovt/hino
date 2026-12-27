import type { Context, MiddlewareHandler } from 'hono'
import type { Container } from '../di/container.js'
import type { InjectionToken } from '../di/tokens.js'
import type { Class } from '../metadata.js'
import type { MetadataKey } from './decorators.js'
import type { InnerRoute, RouteInfo } from './router.js'

/** Decides whether a request may reach the handler. Return `false` for a 403, or throw an exception. */
export interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>
}

export type GuardFunction = (context: ExecutionContext) => boolean | Promise<boolean>

/** A guard class (created by hino), a guard instance, or a plain function. */
export type GuardLike = Class<CanActivate> | CanActivate | GuardFunction

/**
 * @internal The guards that prove who sent the request by themselves, as a signature does, with
 * what the OpenAPI document says of them. `@Public()`, which is about who is logged in, does not
 * take them off a route.
 */
export const SENDER_GUARDS = new WeakMap<GuardLike, SenderGuard>()

/** @internal Hino's guards that have nothing to do with `@Roles()`, for the check of the boot. */
export const READS_NO_ROLES = new WeakSet<GuardLike>()

/** @internal The guards that a decorator of their own brings, with how it is written: for the errors of the boot. */
export const WRITTEN_AS = new WeakMap<GuardLike, string>()

/** @internal */
export interface SenderGuard {
  readonly problems: Readonly<Record<number, string>>
  readonly requestHeaders: Readonly<
    Record<string, { readonly description: string; readonly required: boolean }>
  >
  /** The guard of one app, for what has to be asked of its providers at boot. */
  readonly boot?: (container: Container) => GuardFunction
  /**
   * Hono middleware between all guards of a controller's route and its validation, for what has to
   * know how the handler ended. A route has one such guard at most; a mounted router, a stream
   * and a socket cannot have it. All of these stop the boot. `beforeStop` is that of the app.
   */
  readonly around?: (
    container: Container,
    route: InnerRoute,
    beforeStop: (drain: () => Promise<void>) => void,
  ) => MiddlewareHandler
}

/**
 * @internal Stops the boot when `@Public()`, or `public: true`, would take off a guard that was
 * declared for the same place or for a part of it: whoever wrote it meant it to run, and it
 * would be gone without a word.
 */
export function assertNotTakenOff(guards: readonly GuardLike[], mark: string, where: string): void {
  const guard = guards.find((entry) => !SENDER_GUARDS.has(entry))
  if (!guard) return
  const name = typeof guard === 'function' ? guard.name : guard.constructor.name
  throw new Error(
    `hino: ${where}: ${mark} takes off the guard ${name || '(a function without a name)'}, which would ` +
      `never run. Remove the guard, or ${mark}. A webhook's signature stays when \`webhookSignature()\` ` +
      'is given to the guards itself and not wrapped in a guard of your own; its `secret` may be a ' +
      'function that injects.',
  )
}

/** The GraphQL field that a guard runs for. */
export interface ExecutionField {
  /** The type that has the field: `Query`, `Mutation`, `Book`. */
  readonly type: string
  readonly name: string
}

/** What a guard knows about the current request. */
export class ExecutionContext {
  readonly #resolve: (token: InjectionToken, c: Context) => unknown

  constructor(
    /** The Hono context of the request. */
    readonly c: Context,
    /** The matched route. */
    readonly route: RouteInfo,
    resolve: (token: InjectionToken, c: Context) => unknown,
    /** The field of `hinojs/graphql` that the guard runs for. `undefined` for a route and a mounted router. */
    readonly field?: ExecutionField | undefined,
  ) {
    this.#resolve = resolve
  }

  getClass(): Class {
    return this.route.controller
  }
  getHandler(): Function {
    return this.route.handler
  }

  /** Reads metadata set with `@SetMetadata` or `createDecorator`. A route value wins over a controller value. */
  getMetadata<T>(key: MetadataKey<T>): T | undefined
  getMetadata<T = unknown>(key: unknown): T | undefined
  getMetadata(key: unknown): unknown {
    return this.route.metadata.get(key)
  }

  /** Resolves a provider, including request-scoped ones. */
  get<T>(token: InjectionToken<T>): T {
    return this.#resolve(token, this.c) as T
  }
}

import type { Context } from 'hono'
import type { InjectionToken } from '../di/tokens.js'
import type { Class } from '../metadata.js'
import type { RouteInfo } from './router.js'

/** Decides whether a request may reach the handler. Return `false` for a 403, or throw an exception. */
export interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>
}

export type GuardFunction = (context: ExecutionContext) => boolean | Promise<boolean>

/** A guard class (created by hino), a guard instance, or a plain function. */
export type GuardLike = Class<CanActivate> | CanActivate | GuardFunction

/** What a guard knows about the current request. */
export class ExecutionContext {
  readonly #resolve: (token: InjectionToken, c: Context) => unknown

  constructor(
    /** The Hono context of the request. */
    readonly c: Context,
    /** The matched route. */
    readonly route: RouteInfo,
    resolve: (token: InjectionToken, c: Context) => unknown,
  ) {
    this.#resolve = resolve
  }

  getClass(): Class {
    return this.route.controller
  }

  // biome-ignore lint/complexity/noBannedTypes: mirrors Nest's ExecutionContext.getHandler()
  getHandler(): Function {
    return this.route.handler
  }

  /** Reads metadata set with `@SetMetadata` or `createDecorator`. A route value wins over a controller value. */
  getMetadata<T = unknown>(key: unknown): T | undefined {
    return this.route.metadata.get(key) as T | undefined
  }

  /** Resolves a provider, including request-scoped ones. */
  get<T>(token: InjectionToken<T>): T {
    return this.#resolve(token, this.c) as T
  }
}

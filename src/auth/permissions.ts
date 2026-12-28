import type { Context } from 'hono'
import { Injectable } from '../di/decorators.js'
import { inject } from '../di/inject.js'
import { createToken, type InjectionToken } from '../di/tokens.js'
import { type ClassOrMethodDecorator, UseGuards } from '../http/decorators.js'
import { ForbiddenException } from '../http/exceptions.js'
import { type CanActivate, type ExecutionContext, READS_NO_ROLES, WRITTEN_AS } from '../http/guards.js'
import { livesOn } from '../http/socket.js'
import { Logger } from '../logger.js'
import type { Class } from '../metadata.js'
import { PERMISSIONS_HELD } from '../operation.js'
import { Auth } from './index.js'

/** One kind of thing: its actions, and the type of one record, where there are records. */
type Kind<K> = K extends { actions: string }
  ? [Exclude<keyof K, 'actions' | 'subject'>] extends [never]
    ? K extends { subject: infer S }
      ? 0 extends 1 & S
        ? unknown
        : undefined extends S
          ? 'the subject is one record: write it without ? and without undefined'
          : unknown
      : 'subject' extends keyof K
        ? 'the subject is one record: write it without ? and without undefined'
        : unknown
    : 'a resource has `actions` and `subject`, and nothing else'
  : 'a resource needs its `actions`'

/**
 * What an application's permissions are about: for each kind of thing its actions, and the type of
 * one record, where there are records. `{ order: { actions: 'read' | 'update'; subject: Order } }`
 */
export type PermissionKinds<P> = { [R in keyof P]: Kind<P[R]> }

type Resource<P> = keyof P & string
type ActionOf<P, R extends keyof P> = P[R] extends { actions: infer A extends string } ? A : never
/** The resources that have records. */
type OfRecords<P> = { [R in Resource<P>]: P[R] extends { subject: unknown } ? R : never }[Resource<P>]
type IsUnion<R, All = R> = R extends unknown ? ([All] extends [R] ? false : true) : never
/**
 * The actions of one resource. Of `'order' | 'report'` the actions and the records would be mixed, so
 * that a check of an order compiles without the order. It is said at the action, whose type is this.
 */
type ActionOfOne<P, R extends keyof P> =
  true extends IsUnion<R> ? 'ask about one resource at a time: check which one it is first' : ActionOf<P, R>

/**
 * One question to the application's rule, with the types of {@link definePermissions}:
 * `need.resource === 'order'` says what the action and the subject can be. Without a `subject` the
 * question is whether the caller may do this to some record at all. Name the actions that are allowed
 * and end with `false`: a rule that ends with "or it is their own" allows every action added later.
 */
export type PermissionNeed<P> = {
  [R in Resource<P>]: {
    readonly resource: R
    readonly action: ActionOf<P, R>
    readonly subject?: P[R] extends { subject: infer S } ? S : never
  }
}[Resource<P>]

/** What a rule returns: the function that decides, made with `decide()` of {@link definePermissions}. */
export interface PermissionDecision {
  readonly 'made with decide() of definePermissions()': true
}

/**
 * The application's rule. It is asked once for a request, in a GraphQL mutation once for each of its fields. It may
 * be async, and loads what it needs;
 * what it returns decides, at once, and only `true` passes:
 * `(user) => decide((need) => user.role === 'admin' || need.action === 'read')`.
 */
export type PermissionRule<T = any> = (
  caller: T,
  c: Context,
) => PermissionDecision | Promise<PermissionDecision>

/** @internal */
export const PERMISSIONS = createToken<PermissionRule>('hinojs/auth permissions')

const NO_PERMISSIONS =
  'hinojs/auth: @Permission() is used, but nothing says what a caller may do. Give `permissions` to the ' +
  'auth plugin of the app, for example `permissions: () => (user) => ' +
  "decide((need) => user.role === 'admin')`. In a test, give createTestApp the app's `plugins` too."

/** What `inject(Access)` gives, with the names of {@link definePermissions}. */
export interface PermissionChecks<P> {
  /**
   * What the request's caller may do, to ask without waiting. The rule is asked once for a request.
   * While a WebSocket or an `@Sse()` stream is open, which may be for days, every call asks the
   * authenticator who the caller is now, and then the rule.
   */
  of(c: Context): Promise<CallerPermissions<P>>
}

type Subject<K> = K extends { subject: infer S } ? [subject: S] : []

/** What one caller may do: `const may = await access.of(c)`. */
export interface CallerPermissions<P> {
  /**
   * Whether the caller may do this to this record: `may.can('order', 'update', order)`. `false`
   * when there is no caller. A record that is missing is an error, and never the wider question.
   */
  can<R extends keyof P & string>(resource: R, action: ActionOfOne<P, R>, ...subject: Subject<P[R]>): boolean
  /** Goes on when the caller may. A 401 without a caller, a 403 when they may not. */
  require<R extends keyof P & string>(resource: R, action: ActionOfOne<P, R>, ...subject: Subject<P[R]>): void
  /**
   * Whether the caller may do this to some record at all, as `@Permission()` asks: for a button or
   * a menu. It says nothing about the record at hand.
   */
  canSome<R extends OfRecords<P>>(resource: R, action: ActionOfOne<P, R>): boolean
}

interface Need {
  resource: string
  action: string
  subject?: unknown
}

/** {@link CallerPermissions} without the application's types. */
interface Answers {
  can(resource: string, action: string, ...subject: unknown[]): boolean
  canSome(resource: string, action: string): boolean
  require(resource: string, action: string, ...subject: unknown[]): void
}

@Injectable()
class Checks {
  readonly #auth = inject(Auth)
  readonly #logger = inject(Logger)
  readonly #rule: PermissionRule

  constructor() {
    const rule = inject(PERMISSIONS, { optional: true })
    if (typeof rule !== 'function') throw new Error(NO_PERMISSIONS)
    this.#rule = rule
  }

  /** Asked once for a request, or for a field of `Mutation`. A rule that fails has failed for all of it. */
  of(c: Context): Promise<Answers> {
    if (livesOn(c)) return this.#read(c, this.#auth._callerNow(c))
    let held = PERMISSIONS_HELD.find(c) as Promise<Answers> | undefined
    if (!held) {
      held = this.#read(c, this.#auth.caller(c))
      PERMISSIONS_HELD.set(c, held)
    }
    return held
  }

  async #read(c: Context, asked: Promise<unknown>): Promise<Answers> {
    const caller = await asked
    const decide =
      caller === null ? () => false : ((await this.#rule(caller, c)) as unknown as (need: Need) => unknown)
    if (typeof decide !== 'function') {
      throw new Error(
        'hinojs/auth: `permissions` has to return what decides, `(user) => decide((need) => true or false)`.',
      )
    }
    const can = (resource: string, action: string, ...subject: unknown[]): boolean => {
      if (subject.length === 0) return this.#passes(decide({ resource, action }), resource, action)
      // Without it the rule would hear the wider question, and say yes to that.
      if (subject[0] === undefined || subject[0] === null) {
        throw new Error(
          `hinojs/auth: the record to ask about is missing: can('${resource}', '${action}', …).`,
        )
      }
      return this.#passes(decide({ resource, action, subject: subject[0] }), resource, action)
    }
    return {
      can,
      canSome: (resource: string, action: string) => can(resource, action),
      require: (...need) => {
        if (caller === null) throw this.#auth._refusal()
        if (!can(...need)) throw new ForbiddenException()
      },
    }
  }

  /** Only `true` passes. What is neither `true` nor `false` is a mistake in the rule. */
  #passes(answer: unknown, resource: string, action: string): boolean {
    if (typeof answer === 'boolean') return answer
    const promise = typeof (answer as PromiseLike<unknown> | null | undefined)?.then === 'function'
    // Nobody waits for it, and its error must not end the process.
    if (promise) Promise.resolve(answer).catch(() => {})
    this.#logger.error('The `permissions` rule did not answer true or false, so the caller was refused', {
      resource,
      action,
      answered: promise ? 'a promise' : answer === null ? 'null' : typeof answer,
    })
    return false
  }
}

/** The guard of a `@Permission()`. `'permission' in guard` finds it among the guards of a route. */
export interface PermissionGuard extends Class<CanActivate> {
  /** What it asks: `{ resource: 'order', action: 'update' }`. */
  readonly permission: { readonly resource: string; readonly action: string }
}

/** `@Permission('order', 'update')`, and its guard for a place that has no decorators. */
export interface PermissionUse extends ClassOrMethodDecorator {
  /** For a mounted router: `mount: [{ path, router, guards: [Permission('order', 'read').guard] }]`. */
  readonly guard: PermissionGuard
}

/** The decorator of {@link definePermissions}. */
export type PermissionDecorator<P> = <R extends keyof P & string>(
  resource: R,
  action: ActionOfOne<P, R>,
) => PermissionUse

function permission(resource: string, action: string, ...more: unknown[]): PermissionUse {
  if ([resource, action].some((name) => typeof name !== 'string' || name === '') || more.length > 0) {
    throw new Error(
      "hinojs/auth: @Permission() takes a resource and an action: @Permission('order', 'read').",
    )
  }
  // A class for each use, made at boot as any guard is: so a missing plugin stops the boot, and
  // no use can take the place of another, as the metadata of a method does with its class's.
  @Injectable()
  class Guard implements CanActivate {
    static readonly permission = Object.freeze({ resource, action })
    readonly #auth = inject(Auth)
    readonly #checks = inject(Checks)

    async canActivate({ c }: ExecutionContext): Promise<boolean> {
      await this.#auth.require(c)
      return (await this.#checks.of(c)).can(resource, action)
    }
  }
  // What the route table and the errors of the boot call it.
  Object.defineProperty(Guard, 'name', { value: `Permission(${resource}, ${action})` })
  READS_NO_ROLES.add(Guard)
  WRITTEN_AS.set(Guard, `@Permission('${resource}', '${action}')`)
  return Object.assign(UseGuards(Guard), { guard: Guard })
}

/**
 * The application's permissions, by their names:
 *
 * ```ts
 * type Can = { order: { actions: 'read' | 'update'; subject: Order }; report: { actions: 'read' } }
 * export const { Permission, Access, decide } = definePermissions<Can>()
 * ```
 *
 * `@Permission('order', 'update')` on a route or a controller asks whether the caller may update
 * some order, and brings its guard. **Which order** is asked in the handler, once it is loaded:
 * `const may = await this.access.of(c)`, with `private access = inject(Access)`, and
 * `may.require('order', 'update', order)`. Both ask the rule, the `permissions` option of the auth
 * plugin: `() => (user) => decide((need) => user.role === 'admin' || need.action === 'read')`.
 */
export function definePermissions<P extends PermissionKinds<P> = {}>(): {
  readonly Permission: PermissionDecorator<P>
  readonly Access: InjectionToken<PermissionChecks<P>>
  /** For the rule: gives `need` its type, so that a misspelt resource does not compile there either. */
  readonly decide: (
    decide: (need: PermissionNeed<P>) => boolean,
  ) => PermissionDecision & ((need: PermissionNeed<P>) => boolean)
} {
  return {
    Permission: permission as PermissionDecorator<P>,
    Access: Checks as unknown as InjectionToken<PermissionChecks<P>>,
    decide: (decide) => decide as typeof decide & PermissionDecision,
  }
}

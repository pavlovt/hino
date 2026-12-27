import type { InjectionToken, Scope } from './tokens.js'

export interface InjectOptions {
  /** Return `undefined` instead of throwing when nothing provides the token. */
  optional?: boolean
}

/** What `inject()` and its relatives ask of the container while it creates something. */
export interface InjectionContext {
  resolve(token: InjectionToken, options?: InjectOptions): unknown
  resolveAll(token: InjectionToken): unknown[]
  lazy(token: InjectionToken): () => unknown
  /** The scope of the provider that is being created, whether its class or its registration says so. */
  scope?: Scope
}

let current: InjectionContext | undefined

function context(name: string, field: string): InjectionContext {
  if (!current) {
    throw new Error(
      `hino: ${name}() was called outside an injection context. It works while hino creates a class: ` +
        `in a field initialiser (\`private users = ${field}\`), in the constructor, or in a ` +
        'useFactory function. It does not work inside a method or a handler: keep the field and use ' +
        'it there. For a request-scoped provider in a handler, use `app.resolve(Token, c)`.',
    )
  }
  return current
}

function injectOne<T>(token: InjectionToken<T>): T
function injectOne<T>(token: InjectionToken<T>, options: InjectOptions & { optional: true }): T | undefined
function injectOne<T>(token: InjectionToken<T>, options?: InjectOptions): T | undefined {
  return context('inject', 'inject(UserService)').resolve(token, options) as T | undefined
}

/**
 * A getter for a provider that is created when the getter is first called, not now:
 * `private orders = inject.lazy(OrderService)`, then `this.orders().find(id)`. It is for two
 * services that need each other, where plain `inject()` is a circular dependency. The
 * provider must exist: a missing one is still an error at boot.
 */
function lazy<T>(token: InjectionToken<T>): () => T {
  return context('inject.lazy', 'inject.lazy(UserService)').lazy(token) as () => T
}

/**
 * Returns the instance for a token. Call it in a field initialiser or constructor of a
 * class that hino creates, or inside a `useFactory` function.
 */
export const inject: typeof injectOne & { lazy: typeof lazy } = Object.assign(injectOne, { lazy })

/**
 * Returns what every `{ provide: token, multi: true }` provider gives, in the order they
 * were registered; an empty array when there is none. Call it where `inject()` works.
 */
export function injectAll<T>(token: InjectionToken<T>): T[] {
  return context('injectAll', 'injectAll(Checks)').resolveAll(token) as T[]
}

/** @internal The scope of the provider that is being created now, if one is. */
export function creatingScope(): Scope | undefined {
  return current?.scope
}

/** @internal Keeps the injection context of now, for a function that is called later and may `inject()`. */
export function keepInjectionContext(): <T>(fn: () => T) => T {
  const kept = context('inject', 'inject(UserService)')
  return (fn) => runInInjectionContext(kept, fn)
}

/** Runs `fn` with `context` as the injection context. Calls are synchronous, so nesting is safe. */
export function runInInjectionContext<T>(injection: InjectionContext, fn: () => T): T {
  const previous = current
  current = injection
  try {
    return fn()
  } finally {
    current = previous
  }
}

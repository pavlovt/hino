import type { InjectionToken } from './tokens.js'

export interface InjectOptions {
  /** Return `undefined` instead of throwing when nothing provides the token. */
  optional?: boolean
}

export type Resolve = (token: InjectionToken, options?: InjectOptions) => unknown

let current: Resolve | undefined

/**
 * Returns the instance for a token. Call it in a field initialiser or constructor of a
 * class that hino creates, or inside a `useFactory` function.
 */
export function inject<T>(token: InjectionToken<T>): T
export function inject<T>(
  token: InjectionToken<T>,
  options: InjectOptions & { optional: true },
): T | undefined
export function inject<T>(token: InjectionToken<T>, options?: InjectOptions): T | undefined {
  if (!current) {
    throw new Error(
      'hino: inject() was called outside an injection context. It works while hino creates a class: ' +
        'in a field initialiser (`private users = inject(UserService)`), in the constructor, or in a ' +
        'useFactory function. It does not work inside a method or a handler: keep the field and use ' +
        'it there. For a request-scoped provider in a handler, use `app.resolve(Token, c)`.',
    )
  }
  return current(token, options) as T | undefined
}

/** Runs `fn` with `resolve` as the injection context. Calls are synchronous, so nesting is safe. */
export function runInInjectionContext<T>(resolve: Resolve, fn: () => T): T {
  const previous = current
  current = resolve
  try {
    return fn()
  } finally {
    current = previous
  }
}

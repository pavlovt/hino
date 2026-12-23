import type { AbstractClass } from '../metadata.js'

/** A token for a dependency that is not a class: a value, a config object, an interface. */
export class Token<T> {
  declare readonly __type?: T

  constructor(
    readonly name: string,
    /** Creates the value when nothing else provides the token. May use `inject()`. */
    readonly factory?: () => T,
  ) {}

  toString(): string {
    return `Token(${this.name})`
  }
}

/** Creates a token. With a `factory`, the token provides itself and needs no registration. */
export function createToken<T>(name: string, options: { factory?: () => T } = {}): Token<T> {
  return new Token<T>(name, options.factory)
}

export type InjectionToken<T = unknown> = AbstractClass<T> | Token<T>

export function tokenName(token: InjectionToken): string {
  return token instanceof Token ? token.toString() : token.name || '(anonymous class)'
}

/** Lifetime of a provider. The names match Nest's `Scope`. */
export const Scope = {
  /** One instance per application, created at boot. */
  DEFAULT: 'singleton',
  /** One instance per request, created on first use. */
  REQUEST: 'request',
  /** A new instance for every `inject()` call. */
  TRANSIENT: 'transient',
} as const

export type Scope = (typeof Scope)[keyof typeof Scope]

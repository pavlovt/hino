import type { AbstractClass } from '../metadata.js'

/** A token for a dependency that is not a class: a value, a config object, an interface. */
export class Token<T> {
  declare readonly __type?: T

  constructor(readonly name: string) {}

  toString(): string {
    return `Token(${this.name})`
  }
}

export function createToken<T>(name: string): Token<T> {
  return new Token<T>(name)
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

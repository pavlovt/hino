import type { Context } from 'hono'
import { type AbstractClass, type Class, createMetaKey, getClassMeta } from '../metadata.js'
import { type InjectOptions, runInInjectionContext } from './inject.js'
import { createToken, type InjectionToken, Scope, Token, tokenName } from './tokens.js'

export interface InjectableMeta {
  scope: Scope
}

export const INJECTABLE = createMetaKey<InjectableMeta>('injectable')

/** The Hono `Context` of the current request. Only available to request-scoped providers. */
export const CONTEXT = createToken<Context>('CONTEXT')

export interface ValueProvider<T = any> {
  provide: InjectionToken<T>
  useValue: T
}

export interface ClassProvider<T = any> {
  provide: InjectionToken<T>
  useClass: Class<T>
  scope?: Scope
}

export interface FactoryProvider<T = any> {
  provide: InjectionToken<T>
  /** May use `inject()`. May be async only for singletons, which are awaited at boot. */
  useFactory: () => T | Promise<T>
  scope?: Scope
}

export interface ExistingProvider<T = any> {
  provide: InjectionToken<T>
  useExisting: InjectionToken<T>
}

export type Provider<T = any> =
  Class<T> | ValueProvider<T> | ClassProvider<T> | FactoryProvider<T> | ExistingProvider<T>

interface ProviderRecord {
  token: InjectionToken
  scope: Scope
  create?: () => unknown
  alias?: InjectionToken
  isFactory?: boolean
}

/** Instances that live for one request. */
export interface RequestScope {
  context: Context
  /** In creation order: a provider is added once it and everything it injects exist. */
  instances: Map<InjectionToken, unknown>
  /** Set once `onRequestEnd` has been called for the request. */
  ended?: boolean
  /** Set while an `@Sse()` stream is open: the request ends when the stream does. */
  held?: boolean
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' && value !== null && typeof (value as { then?: unknown }).then === 'function'
  )
}

function isClass(token: InjectionToken): token is AbstractClass {
  return typeof token === 'function'
}

/** Hino calls a constructor without arguments, so one that expects some was written for Nest. */
function construct<T>(cls: Class<T>): T {
  if (cls.length > 0) {
    throw new Error(
      `hino: the constructor of ${cls.name} takes parameters, and hino passes none. Hino does not ` +
        'inject through the constructor: write each dependency as a field, ' +
        '`private users = inject(UserService)`. For a class that needs real arguments, use ' +
        '`{ provide, useFactory }`.',
    )
  }
  return new cls()
}

export class Container {
  readonly #records = new Map<InjectionToken, ProviderRecord>()
  readonly #singletons = new Map<InjectionToken, unknown>()
  /** Singleton instances in creation order, for lifecycle hooks. */
  readonly #created: unknown[] = []
  /** Providers currently being created, outermost first. */
  readonly #path: ProviderRecord[] = []

  constructor() {
    this.#records.set(CONTEXT, { token: CONTEXT, scope: Scope.REQUEST })
  }

  /** Adds a provider. A later registration for the same token replaces the earlier one. */
  register(provider: Provider): this {
    const record = this.#toRecord(provider)
    this.#records.set(record.token, record)
    this.#singletons.delete(record.token)
    if (typeof provider === 'object' && 'useValue' in provider)
      this.#remember(record.token, provider.useValue)
    return this
  }

  /** Registers a class as a singleton unless something already provides it. */
  ensure(cls: Class): this {
    if (!this.#records.has(cls)) this.register(cls)
    return this
  }

  has(token: InjectionToken): boolean {
    if (this.#records.has(token)) return true
    return isClass(token) ? getClassMeta(token, INJECTABLE) !== undefined : token.factory !== undefined
  }

  /** Scope of the provider behind a token, or `undefined` when nothing provides it. */
  scopeOf(token: InjectionToken): Scope | undefined {
    return this.#lookup(token)?.scope
  }

  /** Singleton instances in the order they were created. */
  instances(): readonly unknown[] {
    return this.#created
  }

  /** Creates every registered singleton. Async factories are awaited in registration order. */
  async init(): Promise<void> {
    for (const record of [...this.#records.values()]) {
      if (record.scope !== Scope.DEFAULT || record.alias || this.#singletons.has(record.token)) continue
      if (record.isFactory) {
        const value = this.#create(record, undefined)
        this.#remember(record.token, isThenable(value) ? await value : value)
      } else {
        this.resolve(record.token)
      }
    }
  }

  resolve<T>(token: InjectionToken<T>, options?: InjectOptions, request?: RequestScope): T
  resolve(token: InjectionToken, options?: InjectOptions, request?: RequestScope): unknown {
    const record = this.#lookup(token)
    if (!record) {
      if (options?.optional) return undefined
      throw new Error(
        `hino: no provider for ${tokenName(token)}${this.#trail()}. ` +
          (isClass(token)
            ? `Add @Injectable() to the class ${tokenName(token)}, or give a replacement in \`providers\`. ` +
              'There are no modules: a decorated class provides itself.'
            : 'Add `{ provide, useValue }` or `{ provide, useFactory }` for it to `providers`, or give ' +
              'the token a `factory`.'),
      )
    }
    if (record.alias) return this.resolve(record.alias, options, request)

    if (record.scope === Scope.DEFAULT) {
      if (this.#singletons.has(token)) return this.#singletons.get(token)
      const value = this.#create(record, undefined)
      if (isThenable(value) && record.isFactory) {
        throw new Error(
          `hino: ${tokenName(token)} has an async factory and was injected before it finished${this.#trail()}. ` +
            'List it in `providers` before the providers that inject it.',
        )
      }
      this.#remember(token, value)
      return value
    }

    if (record.scope === Scope.REQUEST) {
      const owner = this.#path.findLast((entry) => entry.scope === Scope.DEFAULT)
      if (owner) {
        throw new Error(
          `hino: singleton ${tokenName(owner.token)} cannot inject request-scoped ${tokenName(token)}. ` +
            `Make ${tokenName(owner.token)} request-scoped, or resolve ${tokenName(token)} inside the handler.`,
        )
      }
      if (!request) {
        throw new Error(`hino: request-scoped ${tokenName(token)} was resolved outside a request.`)
      }
      if (token === CONTEXT) return request.context
      if (request.instances.has(token)) return request.instances.get(token)
      const value = this.#create(record, request)
      request.instances.set(token, value)
      return value
    }

    return this.#create(record, request)
  }

  #lookup(token: InjectionToken): ProviderRecord | undefined {
    const record = this.#records.get(token)
    if (record) return record
    if (isClass(token) && getClassMeta(token, INJECTABLE)) {
      // Decorated classes provide themselves; no registration needed.
      this.register(token as Class)
      return this.#records.get(token)
    }
    if (token instanceof Token && token.factory) {
      this.register({ provide: token, useFactory: token.factory })
      return this.#records.get(token)
    }
    return undefined
  }

  #toRecord(provider: Provider): ProviderRecord {
    if (typeof provider === 'function') {
      return {
        token: provider,
        scope: getClassMeta(provider, INJECTABLE)?.scope ?? Scope.DEFAULT,
        create: () => construct(provider),
      }
    }
    const token = provider.provide
    if (!(token instanceof Token) && typeof token !== 'function') {
      throw new Error('hino: a provider needs a `provide` token (a class or a Token).')
    }
    if ('useValue' in provider) return { token, scope: Scope.DEFAULT }
    if ('useExisting' in provider) return { token, scope: Scope.DEFAULT, alias: provider.useExisting }
    if ('useClass' in provider) {
      const cls = provider.useClass
      return {
        token,
        scope: provider.scope ?? getClassMeta(cls, INJECTABLE)?.scope ?? Scope.DEFAULT,
        create: () => construct(cls),
      }
    }
    return { token, scope: provider.scope ?? Scope.DEFAULT, create: provider.useFactory, isFactory: true }
  }

  #create(record: ProviderRecord, request: RequestScope | undefined): unknown {
    if (this.#path.includes(record)) {
      const cycle = [...this.#path.slice(this.#path.indexOf(record)), record].map((entry) =>
        tokenName(entry.token),
      )
      throw new Error(`hino: circular dependency: ${cycle.join(' -> ')}.`)
    }
    if (!record.create) throw new Error(`hino: ${tokenName(record.token)} cannot be created.`)
    this.#path.push(record)
    try {
      return runInInjectionContext((token, options) => this.resolve(token, options, request), record.create)
    } finally {
      this.#path.pop()
    }
  }

  #remember(token: InjectionToken, value: unknown): void {
    this.#singletons.set(token, value)
    if (typeof value === 'object' && value !== null && !this.#created.includes(value))
      this.#created.push(value)
  }

  #trail(): string {
    if (this.#path.length === 0) return ''
    return ` (needed by ${this.#path.map((entry) => tokenName(entry.token)).join(' -> ')})`
  }
}

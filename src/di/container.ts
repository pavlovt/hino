import type { Context } from 'hono'
import { background } from '../background.js'
import { hasHook } from '../http/request-scope.js'
import { type AbstractClass, type Class, createMetaKey, getClassMeta } from '../metadata.js'
import { hasEverything } from './everything.js'
import { type InjectOptions, runInInjectionContext } from './inject.js'
import { createToken, type InjectionToken, Scope, Token, tokenName } from './tokens.js'

export interface InjectableMeta {
  scope: Scope
}

export const INJECTABLE = createMetaKey<InjectableMeta>('injectable')

/** On a class that a plugin of Hino provides: the plugin and its entry, for the error without it. */
/** Which plugin provides a class of Hino's own, by the class: a subclass of it is the application's. */
export const PROVIDERS = new WeakMap<object, { plugin: string; entry: string }>()

/** The Hono `Context` of the current request. Only available to request-scoped providers. */
export const CONTEXT = createToken<Context>('CONTEXT')

interface Multi {
  /**
   * Adds to the token's list and replaces nothing: every provider of the token with
   * `multi: true` is kept, and `injectAll(token)` returns them all.
   */
  multi?: boolean
}

export interface ValueProvider<T = any> extends Multi {
  provide: InjectionToken<T>
  useValue: T
}

export interface ClassProvider<T = any> extends Multi {
  provide: InjectionToken<T>
  useClass: Class<T>
  scope?: Scope
}

export interface FactoryProvider<T = any> extends Multi {
  provide: InjectionToken<T>
  /** May use `inject()`. May be async only for singletons, which are awaited at boot. */
  useFactory: () => T | Promise<T>
  scope?: Scope
}

export interface ExistingProvider<T = any> extends Multi {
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
  /** The class that `create` makes an instance of, when it is one. */
  cls?: Class
}

/** Instances that live for one request. */
export interface RequestScope {
  context: Context
  /** In creation order: a provider is added once it and everything it injects exist. */
  instances: Map<InjectionToken, unknown>
  /** Set once `onRequestEnd` has been called for the request. */
  ended?: boolean
  /** How many different `instances` there were when `onRequestEnd` was last called. */
  told?: number
  /** Set once a `@Socket()` route's socket is open: the request is over, and its context lives on. */
  over?: boolean
  /** Set while an `@Sse()` stream is open: the request ends when the stream does. */
  held?: boolean
  /** Called once a request that was held is over. */
  released?: Array<(error?: unknown) => void | Promise<void>>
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

const asyncOutsideSingleton = (token: InjectionToken, scope: Scope) =>
  `hino: ${tokenName(token)} has an async factory, and its scope is ${scope}. Only a singleton can ` +
  'have one: it is awaited once, at boot. Make the provider a singleton, or make the factory ' +
  'return at once and let what it returns do the waiting.'

const tooLate = (token: InjectionToken) =>
  new Error(
    `hino: request-scoped ${tokenName(token)} was resolved after its request had ended, and its ` +
      'onRequestEnd() would never be called. Resolve it earlier: in the handler, in a guard, or in front of ' +
      '`next()`. What the request has made already can still be read.',
  )

const mixed = (token: InjectionToken) =>
  `hino: ${tokenName(token)} is provided both with and without \`multi: true\`. A token is either one ` +
  'provider or a list of them: give every provider of the token the same.'

export class Container {
  readonly #records = new Map<InjectionToken, ProviderRecord>()
  readonly #singletons = new Map<InjectionToken, unknown>()
  /** Singleton instances in creation order, for lifecycle hooks. */
  readonly #created: unknown[] = []
  /** Providers currently being created, outermost first. */
  readonly #path: ProviderRecord[] = []
  /** For a token with `multi` providers: the internal token of each, in registration order. */
  readonly #multi = new Map<InjectionToken, Token<unknown>[]>()
  /** Set once the app has booted: told of what is created or provided only afterwards. */
  #late: ((cls: Class, scope: Scope) => void) | undefined

  /** What the errors say: see the constructor. */
  readonly #list: string
  readonly #notWaited: string

  /**
   * `list` is what the option with the providers is called where this container is used, and
   * `notWaited` what to do about an async factory that has not finished: both for the errors.
   */
  constructor(hints: { list?: string; notWaited?: string } = {}) {
    this.#list = hints.list ?? 'providers'
    this.#notWaited = hints.notWaited ?? `List it in \`${this.#list}\` before the providers that inject it.`
    this.#records.set(CONTEXT, { token: CONTEXT, scope: Scope.REQUEST })
  }

  /**
   * Adds a provider. A later registration for the same token replaces the earlier one,
   * unless both have `multi: true`: those are all kept.
   */
  register(provider: Provider): this {
    if (typeof provider === 'object' && provider.multi) return this.#registerMulti(provider)
    const record = this.#toRecord(provider)
    if (this.#multi.has(record.token)) throw new Error(mixed(record.token))
    this.#records.set(record.token, record)
    this.#forget(record.token)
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
    if (this.#records.has(token) || this.#multi.has(token)) return true
    return isClass(token) ? getClassMeta(token, INJECTABLE) !== undefined : token.factory !== undefined
  }

  /** Scope of the provider behind a token, or `undefined` when nothing provides it. */
  scopeOf(token: InjectionToken): Scope | undefined {
    return this.#target(token)?.scope
  }

  /** The provider that makes what the token gives: a `useExisting` stands for another one. */
  #target(token: InjectionToken): ProviderRecord | undefined {
    const passed: InjectionToken[] = []
    let record = this.#lookup(token)
    while (record?.alias) {
      passed.push(record.token)
      if (passed.includes(record.alias)) {
        const cycle = [...passed.slice(passed.indexOf(record.alias)), record.alias].map(tokenName)
        throw new Error(`hino: circular dependency: ${cycle.join(' -> ')}.`)
      }
      record = this.#lookup(record.alias)
    }
    return record
  }

  /** Singleton instances in the order they were created. */
  instances(): readonly unknown[] {
    return this.#created
  }

  /** The classes that providers make instances of, each with its scope. */
  classes(): Array<{ cls: Class; scope: Scope }> {
    const classes: Array<{ cls: Class; scope: Scope }> = []
    for (const record of this.#records.values()) {
      if (record.cls) classes.push({ cls: record.cls, scope: record.scope })
    }
    return classes
  }

  /**
   * From now on `late` is called for what the boot did not see: a singleton that is created,
   * and a class of another scope that provides itself. Once for each.
   */
  watch(late: (cls: Class, scope: Scope) => void): void {
    this.#late = late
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

  /**
   * What every `multi` provider of the token gives, in registration order. An empty array
   * when the token has none.
   */
  resolveAll<T>(token: InjectionToken<T>, request?: RequestScope): T[]
  resolveAll(token: InjectionToken, request?: RequestScope): unknown[] {
    const entries = this.#multi.get(token)
    if (!entries) {
      if (this.#lookup(token)) {
        throw new Error(
          `hino: injectAll(${tokenName(token)}): ${tokenName(token)} has one provider, not a list${this.#trail()}. ` +
            'Use inject(), or add `multi: true` to every provider of the token.',
        )
      }
      return []
    }
    return entries.map((entry) => this.resolve(entry, undefined, request))
  }

  /**
   * A getter that resolves the token when it is first called. The provider must exist now,
   * and a singleton still cannot reach a request-scoped provider.
   */
  lazy<T>(token: InjectionToken<T>, request?: RequestScope): () => T
  lazy(token: InjectionToken, request?: RequestScope): () => unknown {
    if (!this.#lookup(token)) throw this.#missing(token)
    // An alias of a token that nothing provides fails when it is resolved.
    if (this.#target(token)?.scope === Scope.REQUEST) this.#assertNotInSingleton(token)
    let resolved = false
    let value: unknown
    return () => {
      if (!resolved) {
        value = this.resolve(token, undefined, request)
        resolved = true
      }
      return value
    }
  }

  #missing(token: InjectionToken): Error {
    if (this.#multi.has(token)) {
      return new Error(
        `hino: ${tokenName(token)} is a list of providers (\`multi: true\`)${this.#trail()}. ` +
          `Use injectAll(${tokenName(token)}), which returns an array.`,
      )
    }
    // Not inherited: a subclass of the application is its own, and asks for its own decorator.
    const from = isClass(token) ? PROVIDERS.get(token) : undefined
    if (from) {
      return new Error(
        `hino: no provider for ${tokenName(token)}${this.#trail()}. The ${from.plugin}() plugin provides it: ` +
          `add \`${from.plugin}()\` of ${from.entry} to \`plugins\`.`,
      )
    }
    return new Error(
      `hino: no provider for ${tokenName(token)}${this.#trail()}. ` +
        (isClass(token)
          ? `Add @Injectable() to the class ${tokenName(token)}, or give a replacement in \`${this.#list}\`. ` +
            'There are no modules: a decorated class provides itself.'
          : `Add \`{ provide, useValue }\` or \`{ provide, useFactory }\` for it to \`${this.#list}\`, or give ` +
            'the token a `factory`.'),
    )
  }

  #assertNotInSingleton(token: InjectionToken): void {
    const owner = this.#path.findLast((entry) => entry.scope === Scope.DEFAULT)
    if (owner) {
      throw new Error(
        `hino: singleton ${tokenName(owner.token)} cannot inject request-scoped ${tokenName(token)}. ` +
          `Make ${tokenName(owner.token)} request-scoped, or resolve ${tokenName(token)} inside the handler.`,
      )
    }
  }

  #registerMulti(provider: Exclude<Provider, Class>): this {
    const token = provider.provide
    if (!(token instanceof Token) && typeof token !== 'function') {
      throw new Error('hino: a provider needs a `provide` token (a class or a Token).')
    }
    if (this.#records.has(token)) throw new Error(mixed(token))
    const entries = this.#multi.get(token) ?? []
    // Each entry is an ordinary provider under a token of its own, so scopes, async
    // factories and lifecycle hooks work for it as for any other.
    const entry = new Token<unknown>(`${tokenName(token)}[${entries.length}]`)
    const { multi: _multi, ...rest } = provider
    this.register({ ...rest, provide: entry } as Provider)
    // Only now: a provider that was refused leaves no entry behind.
    entries.push(entry)
    this.#multi.set(token, entries)
    return this
  }

  resolve<T>(token: InjectionToken<T>, options?: InjectOptions, request?: RequestScope): T
  resolve(token: InjectionToken, options?: InjectOptions, request?: RequestScope): unknown {
    const record = this.#lookup(token)
    if (!record) {
      if (options?.optional && !this.#multi.has(token)) return undefined
      throw this.#missing(token)
    }
    if (record.alias) {
      // Throws for aliases that go in a circle.
      this.#target(token)
      return this.resolve(record.alias, options, request)
    }

    if (record.scope === Scope.DEFAULT) {
      if (this.#singletons.has(token)) return this.#singletons.get(token)
      const value = this.#create(record, undefined)
      if (isThenable(value) && record.isFactory) {
        // The promise is dropped, so its rejection is nobody's.
        value.then(undefined, () => {})
        throw new Error(
          `hino: ${tokenName(token)} has an async factory and was injected before it finished${this.#trail()}. ` +
            this.#notWaited,
        )
      }
      this.#remember(token, value)
      return value
    }

    if (record.scope === Scope.REQUEST) {
      this.#assertNotInSingleton(token)
      if (!request) {
        throw new Error(`hino: request-scoped ${tokenName(token)} was resolved outside a request.`)
      }
      if (token === CONTEXT) return request.context
      if (request.over) {
        throw new Error(
          `hino: request-scoped ${tokenName(token)} was resolved for the request that opened a socket. That ` +
            'request ended when the socket opened, and what it held is released. In a message handler ' +
            'use a singleton, or a value that the method kept before it returned its handlers.',
        )
      }
      if (request.instances.has(token)) return request.instances.get(token)
      // Its hook has nobody left who calls it. Refused before it is made, so that it takes nothing.
      if (request.ended && typeof record.cls?.prototype?.onRequestEnd === 'function') throw tooLate(token)
      const value = this.#sync(record, this.#create(record, request))
      // One that the request has already, given by a factory, is in the hands of the request.
      const known = request.ended && [...request.instances.values()].includes(value)
      if (request.ended && !known && hasHook(value)) {
        // A factory does not say before what it makes. What this one took is given back at once.
        background((async () => value.onRequestEnd())()).catch(() => {})
        throw tooLate(token)
      }
      request.instances.set(token, value)
      return value
    }

    return this.#sync(record, this.#create(record, request))
  }

  /** What a provider of another scope than singleton made: never a promise, which nothing awaits. */
  #sync(record: ProviderRecord, value: unknown): unknown {
    if (!record.isFactory || !isThenable(value)) return value
    // The promise is dropped, so its rejection is nobody's.
    value.then(undefined, () => {})
    throw new Error(asyncOutsideSingleton(record.token, record.scope))
  }

  #lookup(token: InjectionToken): ProviderRecord | undefined {
    const record = this.#records.get(token)
    if (record) return record
    if (isClass(token) && getClassMeta(token, INJECTABLE)) {
      // Decorated classes provide themselves; no registration needed.
      this.register(token as Class)
      const provided = this.#records.get(token)!
      if (provided.scope !== Scope.DEFAULT) this.#late?.(token as Class, provided.scope)
      return provided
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
        cls: provider,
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
        cls,
      }
    }
    const scope = provider.scope ?? Scope.DEFAULT
    // What an `async` function returns is known before it is called.
    if (scope !== Scope.DEFAULT && provider.useFactory.constructor.name === 'AsyncFunction') {
      throw new Error(asyncOutsideSingleton(token, scope))
    }
    return { token, scope, create: provider.useFactory, isFactory: true }
  }

  /** Runs a function that may `inject()` from this container, as a factory provider's does. */
  run<T>(fn: () => T): T {
    return runInInjectionContext(
      {
        resolve: (token, options) => this.resolve(token, options),
        resolveAll: (token) => this.resolveAll(token),
        lazy: (token) => this.lazy(token),
      },
      fn,
    )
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
      return runInInjectionContext(
        {
          resolve: (token, options) => this.resolve(token, options, request),
          resolveAll: (token) => this.resolveAll(token, request),
          lazy: (token) => this.lazy(token, request),
          scope: record.scope,
        },
        record.create,
      )
    } finally {
      this.#path.pop()
    }
  }

  #remember(token: InjectionToken, value: unknown): void {
    this.#singletons.set(token, value)
    if (typeof value !== 'object' || value === null || hasEverything(value)) return
    if (!this.#created.includes(value)) {
      this.#created.push(value)
      if (this.#late && typeof value.constructor === 'function') {
        this.#late(value.constructor as Class, Scope.DEFAULT)
      }
    }
  }

  /**
   * Drops the instance of a token that is being replaced, also from the lifecycle: a value
   * that nothing can inject any more must not get hooks, jobs or listeners. It stays when
   * another token still gives the same object.
   */
  #forget(token: InjectionToken): void {
    if (!this.#singletons.has(token)) return
    const value = this.#singletons.get(token)
    this.#singletons.delete(token)
    for (const other of this.#singletons.values()) if (other === value) return
    const index = this.#created.indexOf(value)
    if (index >= 0) this.#created.splice(index, 1)
  }

  #trail(): string {
    if (this.#path.length === 0) return ''
    return ` (needed by ${this.#path.map((entry) => tokenName(entry.token)).join(' -> ')})`
  }
}

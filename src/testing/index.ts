import {
  type App,
  type AppOptions,
  createApp,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '../app.js'
import { Container, type Provider } from '../di/container.js'
import { type InjectionToken, Scope, tokenName } from '../di/tokens.js'
import { Logger, SilentLogger } from '../logger.js'

export { connect, SocketRefused, type TestSocket } from './connect.js'

export interface TestAppOptions extends AppOptions {
  /** Providers that replace real ones: `{ provide: Db, useValue: fakeDb }`. They win over everything else. */
  overrides?: Provider[]
}

/**
 * Builds an app for a test. Same as `createApp`, with logging off by default and
 * `overrides` applied last. Send requests with `app.request('/path')`; no server is needed.
 */
export function createTestApp(options: TestAppOptions = {}): Promise<App> {
  const { overrides = [], providers = [], ...rest } = options
  return createApp({ logger: false, ...rest, providers: [...providers, ...overrides] })
}

export interface TestServiceOptions {
  /** Providers for what the service injects: `{ provide: Db, useValue: fakeDb }`. */
  overrides?: Provider[]
}

/**
 * One service for a unit test: `const users = createService(UserService, { overrides })`.
 *
 * It is the constructor call that a class with `inject()` fields cannot have. The service is
 * created with what it injects, and that with what it injects in turn, unless an override
 * takes its place. Nothing else is: there is no app, so no route, no plugin, and no
 * `onApplicationBootstrap()` or `onApplicationShutdown()` is called. The logger is silent
 * unless an override provides `Logger`.
 *
 * It does not wait: for a provider with an async factory, and for the hooks, there is
 * {@link startService}.
 */
export function createService<T>(service: InjectionToken<T>, options: TestServiceOptions = {}): T {
  const notWaited =
    'createService() waits for nothing. Use `await startService()`, with the async provider in ' +
    '`overrides` before the providers that inject it.'
  return containerOf(options, { list: 'overrides', notWaited }).resolve(service)
}

/** What {@link startService} started. */
export interface StartedService<T> {
  readonly service: T
  /**
   * Calls the `onApplicationShutdown()` of the service and of what was created with it, the last
   * one first, and waits for them. All are called, also when one fails: it then rejects with that
   * error. Safe to call twice.
   */
  close(): Promise<void>
}

/**
 * One service that has started, for a test of what {@link createService} leaves out:
 * `const { service, close } = await startService(Prices, { overrides })`.
 *
 * The async factories in `overrides` are awaited, in the order of the list. Then
 * `onApplicationBootstrap()` is called on the service and on what was created with it, as an app
 * does at boot, and `close()` calls `onApplicationShutdown()`. An override that has these methods
 * gets them too. When something fails, what was created is closed and the error is thrown.
 *
 * There is still no app, so no route and no plugin: what `@Cron()`, `@OnEvent()` or
 * `@Consume()` marks does not run by itself, and a provider of the request scope cannot be created.
 */
export async function startService<T>(
  service: InjectionToken<T>,
  options: TestServiceOptions = {},
): Promise<StartedService<T>> {
  const container = containerOf(options, { list: 'overrides' })
  let closing: Promise<void> | undefined
  const close = () => {
    closing ??= shutDown(container)
    return closing
  }
  try {
    await container.init()
    const started = container.resolve(service)
    assertHooksRun(container, service, started)
    for (const instance of [...container.instances()]) await (instance as Hooks).onApplicationBootstrap?.()
    return { service: started, close }
  } catch (error) {
    // The first error is the one to report.
    await close().catch(() => {})
    throw error
  }
}

/** Hooks belong to singletons, as in an app: on anything else they would be left out without a word. */
function assertHooksRun(container: Container, token: InjectionToken, started: unknown): void {
  if (container.scopeOf(token) === Scope.DEFAULT) return
  const hooks = (['onApplicationBootstrap', 'onApplicationShutdown'] as const).filter(
    (hook) => typeof (started as Hooks | null | undefined)?.[hook] === 'function',
  )
  if (hooks.length === 0) return
  throw new Error(
    `hino: startService(${tokenName(token)}): ${tokenName(token)} is transient, and has ${hooks.join('() and ')}(). ` +
      'Only singletons get these calls, in an app too. Make it a singleton, or use createService() and ' +
      'call them in the test.',
  )
}

type Hooks = Partial<OnApplicationBootstrap & OnApplicationShutdown>

function containerOf(options: TestServiceOptions, hints: { list: string; notWaited?: string }): Container {
  const container = new Container(hints)
  container.register({ provide: Logger, useValue: new SilentLogger() })
  for (const provider of options.overrides ?? []) container.register(provider)
  return container
}

async function shutDown(container: Container): Promise<void> {
  const errors: unknown[] = []
  for (const instance of [...container.instances()].reverse()) {
    try {
      await (instance as Hooks).onApplicationShutdown?.()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1) throw new AggregateError(errors, 'Several services failed to shut down')
}

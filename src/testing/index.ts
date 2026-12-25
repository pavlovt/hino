import { type App, type AppOptions, createApp } from '../app.js'
import { Container, type Provider } from '../di/container.js'
import type { InjectionToken } from '../di/tokens.js'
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
 * It does not wait: a provider with an async factory, and one of the request scope, need
 * `createTestApp()`.
 */
export function createService<T>(service: InjectionToken<T>, options: TestServiceOptions = {}): T {
  const container = new Container()
  container.register({ provide: Logger, useValue: new SilentLogger() })
  for (const provider of options.overrides ?? []) container.register(provider)
  return container.resolve(service)
}

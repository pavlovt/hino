import { type App, type AppOptions, createApp } from '../app.js'
import type { Provider } from '../di/container.js'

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

// What a web framework needs of the API: one function that answers a request.
import { join } from 'node:path'
import { type App, createApp, parseConfig } from 'hinojs'
import { files, options } from './app.js'
import { Env, settings } from './config.js'

/** Starts the API. `env` is where the framework keeps the environment; `process.env` in Node. */
export function startTracker(env: Record<string, string | undefined> = process.env): Promise<App> {
  const values = parseConfig(settings, { source: () => env })
  return createApp({
    ...options,
    providers: [...options.providers, { provide: Env, useValue: values }],
    plugins: [...options.plugins, files(join(values.DATA_DIR, 'files'))],
  })
}

const KEY = Symbol.for('tracker-api')
const store = globalThis as { [KEY]?: Promise<App> }

/**
 * The one instance of this process, started by the first call. It is kept on `globalThis`, because a
 * framework may load this module more than once: a bundle for pages and one for routes, or a reload
 * during development. A start that failed is not kept, so the next request tries again.
 */
export function tracker(env?: Record<string, string | undefined>): Promise<App> {
  store[KEY] ??= startTracker(env).catch((error: unknown) => {
    store[KEY] = undefined
    throw error
  })
  return store[KEY]
}

/** Ends the instance, if there is one: open streams, then the database. */
export async function stopTracker(): Promise<void> {
  const app = await store[KEY]
  store[KEY] = undefined
  await app?.close()
}

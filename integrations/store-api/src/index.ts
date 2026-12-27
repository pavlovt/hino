// What a web framework needs of the store: one function that answers a request.
import { join } from 'node:path'
import { type App, createApp, parseConfig } from 'hinojs'
import { diskStorage } from 'hinojs/storage'
import { storeOptions } from './app.js'
import { settings } from './config.js'
import { LocalMigrations } from './database.js'
import { printedMail } from './mails.js'
import { Seed, seedAccounts } from './seed.js'

/**
 * Starts the store. `env` is where the framework keeps the environment; `process.env` in Node. With
 * DEVELOPMENT, an empty database is filled with made-up rows.
 */
export async function startStore(env: Record<string, string | undefined> = process.env): Promise<App> {
  const values = parseConfig(settings, { source: () => env, name: 'environment' })
  const options = storeOptions({
    env: values,
    files: diskStorage(join(values.DATA_DIR, 'files')),
    mails: printedMail,
  })
  const app = await createApp({ ...options, providers: [LocalMigrations, ...options.providers, Seed] })
  try {
    if (values.DEVELOPMENT && (await app.get(Seed).run())) {
      const { customer, admin } = seedAccounts
      // In the message, since the logger hides a field that is called `password`.
      app.logger.info(
        `Made-up rows were written. Sign in as ${customer.email} or ${admin.email} with "${customer.password}"`,
      )
    }
  } catch (error) {
    await app.close()
    throw error
  }
  return app
}

const KEY = Symbol.for('store-api')
const kept = globalThis as { [KEY]?: Promise<App> }

/**
 * The one instance of this process, started by the first call. It is kept on `globalThis`, because a
 * framework may load this module more than once. A start that failed is not kept, so the next request
 * tries again.
 */
export function store(env?: Record<string, string | undefined>): Promise<App> {
  kept[KEY] ??= startStore(env).catch((error: unknown) => {
    kept[KEY] = undefined
    throw error
  })
  return kept[KEY]
}

/** Ends the instance, if there is one: open streams, then the database. */
export async function stopStore(): Promise<void> {
  const app = await kept[KEY]
  kept[KEY] = undefined
  await app?.close()
}

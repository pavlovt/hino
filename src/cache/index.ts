import type { App, Plugin } from '../app.js'
import { inject } from '../di/inject.js'
import { EventBus } from '../events/index.js'
import { Logger } from '../logger.js'
import { Cache } from './cache.js'
import { type CacheStore, memoryStore } from './store.js'

export { Cache, type Cached, type EntryOptions } from './cache.js'
export {
  type CacheFill,
  type CacheStore,
  memoryStore,
  type RedisStoreClient,
  redisStore,
} from './store.js'

export interface CacheOptions {
  /**
   * Where entries are kept. Default: `memoryStore()`, which one process sees. With more than
   * one instance, pass a store they share, `redisStore(redis)`, or give the app
   * `events({ transport })`, through which a `set` or a delete drops the others' entries.
   */
  store?: CacheStore
}

/**
 * Enables `Cache`: `createApp({ plugins: [cache()] })`. With the `events()` plugin, what one
 * instance changes is broadcast to the others.
 *
 * On Cloudflare Workers give it a store that all instances share, `durableStores(env.HINO).cache`: in
 * memory, a delete or a dropped tag reaches the instance alone that ran it, and the others go on
 * answering with the old value until its `ttl` is over. The app warns about that at boot.
 */
export function cache(options: CacheOptions = {}): Plugin {
  return {
    name: 'cache',
    providers: [
      { provide: Cache, useFactory: () => new Cache(options.store ?? memoryStore(), inject(Logger)) },
    ],
    setup(app: App) {
      // Every plugin's providers are registered before any `setup` runs, so this finds the bus
      // whether `events()` is listed before `cache()` or after it.
      const values = app.get(Cache)
      // A test may have put a fake in its place, which hears nothing.
      if (values instanceof Cache && app.container.has(EventBus)) values._connect(app.get(EventBus))
    },
    startOnDemand(app: App) {
      // Whoever passes `memoryStore()` has asked for it.
      if (options.store || !(app.get(Cache) instanceof Cache)) return
      app.logger.warn(
        'The cache is in memory, and this app runs in many instances that come and go, each with a memory of ' +
          'its own: a delete or a dropped tag reaches one of them, and in the others an entry ends by its `ttl` ' +
          'alone. Pass cache({ store }) with a store that they share: durableStores(env.HINO).cache, from ' +
          'hinojs/cloudflare, or your own.',
      )
    },
  }
}

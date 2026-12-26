// What the app talks to. Without a variable it is in this process, so `npx tsx main.ts` needs no
// server; with DATABASE_URL, REDIS_URL and FILES_DIR it is the real thing.
import { type Provider, parseConfig } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import { diskStorage, memoryStorage, type StorageAdapter } from 'hinojs/storage'
import { Redis } from 'ioredis'
import { type Environment, environment } from './config.js'
import { Database, migrations } from './database.js'

export interface Adapters {
  env: Environment
  /** What the instances share: the counts, the lock of the jobs, and the news for open pages. */
  redis?: Redis
  files: StorageAdapter
  providers: Provider[]
}

export async function fromEnvironment(): Promise<Adapters> {
  const env = parseConfig(environment, { name: 'environment' })
  return {
    env,
    ...(env.REDIS_URL && { redis: new Redis(env.REDIS_URL) }),
    files: env.FILES_DIR ? diskStorage(env.FILES_DIR) : memoryStorage(),
    // PostgreSQL inside this process (PGlite), with the same migrations, and empty at each start.
    providers: env.DATABASE_URL ? [] : [await memoryDatabase(Database, { migrations })],
  }
}

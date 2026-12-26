// What the app talks to. Without a variable it is in this process, so `npx tsx main.ts` needs no
// server; with DATABASE_URL, REDIS_URL, SMTP_URL and FILES_DIR it is the real thing.
import { type Provider, parseConfig } from 'hinojs'
import { memoryDatabase } from 'hinojs/drizzle'
import type { MailTransport } from 'hinojs/mail'
import { smtp } from 'hinojs/mail/smtp'
import type { QueueAdapter } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'
import { diskStorage, memoryStorage, type StorageAdapter } from 'hinojs/storage'
import { Redis } from 'ioredis'
import { type Environment, environment } from './config.js'
import { Database, migrations } from './database.js'
import { FakePayments } from './payments/fake-provider.js'
import { PaymentProvider } from './payments/provider.js'

export interface Adapters {
  env: Environment
  redis?: Redis
  queue?: QueueAdapter
  transport: MailTransport
  files: StorageAdapter
  providers: Provider[]
}

/** A mail server on this machine, such as Mailpit, has no TLS. Any other has to. */
const LOCAL = /^smtp:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/

/** Development only: it prints the address and the text. */
const terminalMail: MailTransport = {
  async send({ to, subject, text }) {
    console.log(`\nMail to ${to.map(({ address }) => address).join(', ')}: ${subject}\n${text}\n`)
    return undefined
  },
}

export async function fromEnvironment(): Promise<Adapters> {
  const env = parseConfig(environment, { name: 'environment' })
  // A real database without NODE_ENV=production is a server where somebody forgot it, or a trial.
  if (env.NODE_ENV === 'production' || (env.DATABASE_URL && env.PAYMENTS !== 'fake')) {
    throw new Error(
      'FakePayments takes no money: write a PaymentProvider for yours and name it here instead. ' +
        'To try the shop on a real database, set PAYMENTS=fake.',
    )
  }
  const redis = env.REDIS_URL ? new Redis(env.REDIS_URL) : undefined
  return {
    env,
    ...(redis && { redis, queue: bullmq({ connection: { url: env.REDIS_URL! }, prefix: 'shop' }) }),
    transport: env.SMTP_URL ? smtp({ url: env.SMTP_URL, plaintext: LOCAL.test(env.SMTP_URL) }) : terminalMail,
    files: env.FILES_DIR ? diskStorage(env.FILES_DIR) : memoryStorage(),
    providers: [
      { provide: PaymentProvider, useClass: FakePayments },
      // PostgreSQL inside this process (PGlite), with the same migrations, and empty at each start.
      ...(env.DATABASE_URL ? [] : [await memoryDatabase(Database, { migrations })]),
    ],
  }
}

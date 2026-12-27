// The environment, checked at boot. `startStore()` in index.ts says where the values come from.
import { createConfig } from 'hinojs'
import { z } from 'zod'

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined)

export const settings = z.object({
  // Without it the app uses PGlite: PostgreSQL inside this process, kept in DATA_DIR.
  DATABASE_URL: optional,
  DATA_DIR: z.string().default('.data'),
  // The SQL that creates the tables, for PGlite. Seen from the folder of the app that runs, which is this
  // package or the front end beside it.
  MIGRATIONS_DIR: z.string().default('../store-api/migrations'),
  // better-auth signs its cookies with it. `openssl rand -base64 32` makes one.
  BETTER_AUTH_SECRET: z.string().min(32),
  // Where a browser reaches the app. Changes are accepted from pages of this origin only.
  APP_URL: z.url(),
  // Opens the schema and the GraphiQL page, and fills an empty database with made-up rows, whose accounts have
  // passwords that everybody can read. Closed where the variable is missing.
  DEVELOPMENT: z.stringbool().default(false),
  // How long the faked payment takes, in milliseconds.
  PAYMENT_DELAY: z.coerce.number().int().min(0).default(1000),
})

export const Env = createConfig(settings, { name: 'environment' })
export type Settings = z.output<typeof settings>

/** The app is under it, as a front end that has the app in its server expects it. */
export const PREFIX = 'api'

/** ISO 4217. The store has one currency. */
export const CURRENCY = 'EUR'

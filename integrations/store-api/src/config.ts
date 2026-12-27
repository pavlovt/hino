// The environment, checked at boot.
import { createConfig } from 'hinojs'
import { z } from 'zod'

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined)

export const Env = createConfig(
  z.object({
    // Without it the app uses PGlite: PostgreSQL inside this process, kept in DATA_DIR.
    DATABASE_URL: optional,
    DATA_DIR: z.string().default('.data'),
    // The SQL that creates the tables, for PGlite. Seen from the folder of the app that runs.
    MIGRATIONS_DIR: z.string().default('migrations'),
    // better-auth signs its cookies with it. `openssl rand -base64 32` makes one.
    BETTER_AUTH_SECRET: z.string().min(32),
    // Where a browser reaches the app. Changes are accepted from pages of this origin only.
    APP_URL: z.url(),
    // How long the faked payment takes, in milliseconds.
    PAYMENT_DELAY: z.coerce.number().int().min(0).default(1000),
  }),
  { name: 'environment' },
)

/** ISO 4217. The store has one currency. */
export const CURRENCY = 'EUR'

// The environment, checked at boot. `startTracker()` in index.ts says where the values come from,
// because each web framework loads its `.env` file in its own way.
import { createConfig } from 'hinojs'
import { z } from 'zod'

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined)

export const settings = z.object({
  // Without it the app uses PGlite: PostgreSQL inside this process, kept in DATA_DIR.
  DATABASE_URL: optional,
  // The files of the attachments, and PGlite's database.
  DATA_DIR: z.string().default('.data'),
  // The SQL that creates the tables, for PGlite. Seen from the folder of the app that runs. It is not
  // worked out from `import.meta.url`: a bundler moves this file away from the folder.
  MIGRATIONS_DIR: z.string().default('../api/migrations'),
  // better-auth signs its cookies with it. `openssl rand -base64 32` makes one.
  BETTER_AUTH_SECRET: z.string().min(32),
  // Where a browser reaches the app. Changes are accepted from pages of this origin only.
  APP_URL: z.url(),
})

export const Env = createConfig(settings, { name: 'environment' })

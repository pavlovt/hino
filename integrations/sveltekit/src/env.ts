// SvelteKit reads `.env` and hands over only what is named here. What each one means, and which it can do
// without, the API checks when it starts: see config.ts of tracker-api.
import { defineEnvVars } from '@sveltejs/kit/env'

const passedOn = { schema: (value: string | undefined) => value }

export const variables = defineEnvVars({
  DATABASE_URL: passedOn,
  DATA_DIR: passedOn,
  MIGRATIONS_DIR: passedOn,
  BETTER_AUTH_SECRET: passedOn,
  APP_URL: passedOn,
})

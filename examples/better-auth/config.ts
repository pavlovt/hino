// The environment, checked at boot: a missing or short value stops the application there.
import { createConfig } from 'hinojs'
import { z } from 'zod'

export const Env = createConfig(
  z.object({
    DATABASE_URL: z.url(),
    // better-auth signs its cookies with this. `openssl rand -base64 32` makes one.
    BETTER_AUTH_SECRET: z.string().min(32),
    // Where the application is reached. better-auth trusts requests from this origin only.
    BETTER_AUTH_URL: z.url(),
  }),
  { name: 'environment' },
)

// The environment, checked at boot. In development nothing has to be set. There is no secret among
// it: sessions are random and in the database.
import { createConfig } from 'hinojs'
import { z } from 'zod'

const NEEDED_IN_PRODUCTION = ['PUBLIC_URL', 'DATABASE_URL', 'REDIS_URL', 'FILES_DIR', 'TRUST_PROXY'] as const

export const environment = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    /** The address in the browser. Forms and sockets of a page from any other are refused. */
    PUBLIC_URL: z.url().optional(),
    /**
     * How many proxies are in front of the app, 0 for none: see docs/rate-limiting.md. With a wrong 0 all
     * people have the address of the proxy, and one who tries passwords locks everybody out.
     */
    TRUST_PROXY: z.coerce.number().int().min(0).optional(),
    DATABASE_URL: z.url().optional(),
    REDIS_URL: z.url().optional(),
    FILES_DIR: z.string().min(1).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return
    for (const name of NEEDED_IN_PRODUCTION) {
      if (env[name] === undefined)
        ctx.addIssue({ code: 'custom', path: [name], message: 'Required in production' })
    }
    // Without TLS the cookie of the session is there to be read on the way.
    if (env.PUBLIC_URL && !env.PUBLIC_URL.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_URL'],
        message: 'Must begin with https:// in production',
      })
    }
  })
  .transform((env) => ({ ...env, ORIGIN: new URL(env.PUBLIC_URL ?? `http://localhost:${env.PORT}`).origin }))

export type Environment = z.output<typeof environment>
export const Env = createConfig(environment, { name: 'environment' })

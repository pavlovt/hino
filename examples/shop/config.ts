// The environment, checked at boot. In development nothing has to be set. In production what is
// missing stops the start, so that nobody sells with a queue in memory or a made-up secret.
import { randomBytes } from 'node:crypto'
import { createConfig } from 'hinojs'
import { z } from 'zod'

const NEEDED_IN_PRODUCTION = [
  'DATABASE_URL',
  'REDIS_URL',
  'SMTP_URL',
  'FILES_DIR',
  'JWT_SECRET',
  'PAYMENT_WEBHOOK_SECRET',
  'TRUST_PROXY',
] as const

export const environment = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(3000),
    /**
     * How many proxies are in front of the app, 0 for none: see docs/rate-limiting.md. With a wrong 0 all
     * people have the address of the proxy, and one who tries passwords locks everybody out.
     */
    TRUST_PROXY: z.coerce.number().int().min(0).optional(),
    DATABASE_URL: z.url().optional(),
    REDIS_URL: z.url().optional(),
    SMTP_URL: z.url().optional(),
    MAIL_FROM: z.email().default('no-reply@shop.example'),
    FILES_DIR: z.string().min(1).optional(),
    JWT_SECRET: z.string().min(32).optional(),
    PAYMENT_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
    /** `fake`: with a real database too, every order is paid without money. Never in production. */
    PAYMENTS: z.enum(['fake']).optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return
    for (const name of NEEDED_IN_PRODUCTION) {
      if (env[name] === undefined)
        ctx.addIssue({ code: 'custom', path: [name], message: 'Required in production' })
    }
  })
  // Random, and not a text in this file: if NODE_ENV is forgotten on a server, tokens end with
  // the process, but nobody can sign one with a secret that is on GitHub.
  .transform((env) => ({
    ...env,
    JWT_SECRET: env.JWT_SECRET ?? randomBytes(32).toString('hex'),
    PAYMENT_WEBHOOK_SECRET: env.PAYMENT_WEBHOOK_SECRET ?? `whsec_${randomBytes(32).toString('base64')}`,
  }))

export type Environment = z.output<typeof environment>
export const Env = createConfig(environment, { name: 'environment' })

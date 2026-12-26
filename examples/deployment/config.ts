// The settings of a process are environment variables. The platform gives them: a ConfigMap and a
// Secret in Kubernetes, Secrets Manager or Key Vault behind them in a cloud.
import { createConfig, parseConfig } from 'hinojs'
import { z } from 'zod'

const environment = z.object({
  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),
  PORT: z.coerce.number().int().default(3000),
  /** How many proxies are in front of the app: docs/rate-limiting.md, "The client's address". */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
})
export type Environment = z.infer<typeof environment>

/** For the providers. A variable that is missing or wrong stops the boot, and the error names it. */
export const Env = createConfig(environment, { name: 'environment' })

/** For what is needed before there is an app: the port, and the address of Redis. */
export const readEnvironment = () => parseConfig(environment, { name: 'environment' })

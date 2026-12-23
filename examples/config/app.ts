/**
 * Configuration: environment variables checked against a schema at boot, then injected
 * with their types.
 *
 * Guide: docs/configuration.md
 *
 * Not like Nest: no `ConfigModule.forRoot()` and no `configService.get<string>('KEY')`
 * with a type you promise by hand. `createConfig(schema)` returns a token; `inject(Env)`
 * gives the validated object, and a wrong variable stops the boot with every problem listed.
 */
import { type AppOptions, Controller, createApp, createConfig, Get, Injectable, inject } from 'hinojs'
import { z } from 'zod'

export const EnvSchema = z.object({
  // Environment variables are strings: coerce, and give defaults where there is a safe one.
  PORT: z.coerce.number().int().default(3000),
  PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  // No default: the app must not start without it.
  PUBLIC_URL: z.url(),
})

// Reads process.env, once, when the first provider that injects it is created at boot.
export const Env = createConfig(EnvSchema, { name: 'environment' })

@Injectable()
export class Links {
  private env = inject(Env) // { PORT: number; PAGE_SIZE: number; LOG_LEVEL: ...; PUBLIC_URL: string }

  to = (path: string) => new URL(path, this.env.PUBLIC_URL).href
}

@Controller('settings')
export class SettingsController {
  private env = inject(Env)
  private links = inject(Links)

  @Get()
  show() {
    return { pageSize: this.env.PAGE_SIZE, logLevel: this.env.LOG_LEVEL, self: this.links.to('/settings') }
  }
}

export const options = { controllers: [SettingsController] } satisfies AppOptions

export const buildApp = () => createApp(options)

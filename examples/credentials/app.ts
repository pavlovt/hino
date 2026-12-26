/**
 * Several kinds of credentials in one application: people send a JWT, machines send an API
 * key, and `firstOf()` asks the one that the request has credentials for.
 *
 * Guide: docs/auth.md
 *
 * Not like Nest: no Passport strategies and no `AuthGuard(['jwt', 'api-key'])`. An
 * authenticator is an object that says who a request is from; `firstOf()` makes one of
 * several, and the guards of `hinojs/auth` work with it as with any other.
 */
import { createHash } from 'node:crypto'
import {
  type AppOptions,
  Controller,
  createApp,
  createConfig,
  Get,
  type Input,
  inject,
  Post,
  Public,
  Roles,
} from 'hinojs'
import {
  AUTHENTICATOR,
  auth,
  callerKey,
  firstOf,
  RolesGuard,
  type SelectiveAuthenticator,
  SignedIn,
} from 'hinojs/auth'
import { jwtAuthenticator } from 'hinojs/auth/jwt'
import type { Context } from 'hono'
import { z } from 'zod'

// No default: a secret that is written in the code is known to everyone who reads it.
export const Env = createConfig(
  z.object({ JWT_SECRET: z.string().min(32), PRINTER_API_KEY: z.string().min(16) }),
  { name: 'environment' },
)

export type Who =
  | { kind: 'person'; sub: string; role: 'admin' | 'member' }
  | { kind: 'machine'; sub: string; role: 'printer' }

export const Caller = callerKey<Who>()

// Keys are compared by their hash, as a table of keys would keep them.
const hash = (key: string) => createHash('sha256').update(key).digest('hex')

function apiKeys(): SelectiveAuthenticator<Who> {
  const machines = new Map<string, Who>([
    [hash(inject(Env).PRINTER_API_KEY), { kind: 'machine', sub: 'printer', role: 'printer' }],
  ])
  return {
    // Is the header there, right or wrong: a wrong key is not signed in, whatever else comes.
    has: (c) => c.req.header('x-api-key') !== undefined,
    authenticate: (c) => machines.get(hash(c.req.header('x-api-key') ?? '')),
  }
}

@Controller()
export class JobController {
  private authenticator = inject(AUTHENTICATOR)

  @Get('me')
  me(_input: Input, c: Context) {
    return Caller.get(c)
  }

  @Roles('printer')
  @Post('jobs/next')
  next() {
    return { job: 1 }
  }

  @Roles('admin')
  @Get('jobs')
  jobs() {
    return []
  }

  // No guard runs for a public route, so it asks the authenticator itself.
  @Public()
  @Get('greeting')
  async greeting(_input: Input, c: Context) {
    const who = (await this.authenticator.authenticate(c)) as Who | null | undefined
    return { hello: who?.sub ?? 'stranger' }
  }
}

export const options = {
  controllers: [JobController],
  plugins: [
    auth<Who>({
      authenticator: () =>
        firstOf(apiKeys(), jwtAuthenticator<Who>({ secret: () => inject(Env).JWT_SECRET, alg: 'HS256' })),
      roles: (who) => [who.role],
    }),
  ],
  guards: [SignedIn, RolesGuard],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

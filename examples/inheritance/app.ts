/**
 * Inheritance: one base controller for the routes that several resources share, and what a
 * subclass keeps of its guards and of `@Public()`.
 *
 * Guide: docs/controllers.md (Inheritance) and docs/guards.md (Where guards apply)
 *
 * Not like Nest: the same idea, but a subclass cannot lose a guard without a word. It adds
 * guards after those of its base; `@Public()` on a subclass of a guarded class, or a base
 * method that is `@Public()` in a subclass with guards of its own, stops the boot.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  Delete,
  type ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Public,
  UseGuards,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'

interface User {
  name: string
  accountant: boolean
}

interface Entry {
  id: number
  owner: string
  title: string
}

export const Caller = callerKey<User>()

// In place of a table of users and sessions: see the examples auth-jwt and better-auth.
const users = new Map<string, User>([
  ['token-of-ada', { name: 'ada', accountant: true }],
  ['token-of-bob', { name: 'bob', accountant: false }],
])

/** Stands for one table of a database. A record that is not the caller's does not exist. */
export class Store {
  private rows: Map<number, Entry>

  constructor(rows: Entry[]) {
    this.rows = new Map(rows.map((row) => [row.id, row]))
  }

  of = (owner: string) => [...this.rows.values()].filter((row) => row.owner === owner)

  find(id: number, owner: string) {
    const row = this.rows.get(id)
    if (row?.owner !== owner) throw new NotFoundException('No such entry')
    return row
  }

  remove(id: number, owner: string) {
    this.find(id, owner)
    this.rows.delete(id)
  }

  size = () => this.rows.size
}

@Injectable()
export class Notes extends Store {
  constructor() {
    super([{ id: 1, owner: 'ada', title: 'Call the bank' }])
  }
}

@Injectable()
export class Invoices extends Store {
  constructor() {
    super([{ id: 1, owner: 'ada', title: 'Invoice 2026-001' }])
  }
}

const byId = { params: z.object({ id: z.coerce.number().int() }) }

/** Has no `@Controller`, so it has no routes of its own: its subclasses have them. */
export abstract class CrudController {
  protected abstract readonly store: Store

  @Public()
  @Get('count')
  count() {
    return { count: this.store.size() }
  }

  @Get()
  list(_input: Input, c: Context) {
    return this.store.of(Caller.get(c).name)
  }

  @Get(':id', byId)
  one({ params }: Input<typeof byId>, c: Context) {
    return this.store.find(params.id, Caller.get(c).name)
  }

  @Delete(':id', byId)
  remove({ params }: Input<typeof byId>, c: Context) {
    this.store.remove(params.id, Caller.get(c).name)
  }
}

export class AccountantsOnly implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (!Caller.get(context.c).accountant) throw new ForbiddenException('For accountants')
    return true
  }
}

// Gets the four routes as they are. `count` stays public.
@Controller('notes')
export class NoteController extends CrudController {
  protected readonly store = inject(Notes)
}

// Runs the app's SignedIn first, then this guard, for every inherited route.
@Controller('invoices')
@UseGuards(AccountantsOnly)
export class InvoiceController extends CrudController {
  protected readonly store = inject(Invoices)

  // The base made this public, and this class has a guard of its own, so it has to say which
  // one holds. Without `@Public()` or this override, the application does not start.
  @Public()
  override count() {
    return super.count()
  }
}

export const options = {
  controllers: [NoteController, InvoiceController],
  plugins: [
    auth<User>({
      authenticator: () => ({
        challenge: 'Bearer',
        authenticate: (c) => users.get(c.req.header('authorization')?.replace(/^Bearer /, '') ?? ''),
      }),
    }),
  ],
  guards: [SignedIn],
  requireGuards: true,
} satisfies AppOptions

export const buildApp = () => createApp(options)

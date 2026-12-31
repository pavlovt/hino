/**
 * Database: Kysely on PostgreSQL: a provider for the connection, a transaction that methods
 * share, a job that is stored in that transaction with `kyselyOutbox()`, and the database's errors as
 * HTTP errors with `databaseErrors()` of `hinojs/postgres`.
 *
 * Guides: docs/orms.md, and docs/outbox.md for the outbox.
 *
 * Not like Nest: no database module and no `@InjectRepository()`. `Database` in database.ts is
 * an ordinary provider, and a service takes `inject(Database).db`. There is no `Repository` and
 * no `paginate`: those are of `hinojs/drizzle`.
 */

import { randomBytes, scryptSync } from 'node:crypto'
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  NotFoundException,
  Post,
  Public,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { kyselyOutbox, Outbox } from 'hinojs/outbox/kysely'
import { databaseErrors } from 'hinojs/postgres'
import { Consume, createQueue, type JobContext, queues } from 'hinojs/queue'
import type { Context } from 'hono'
import type { Kysely } from 'kysely'
import { jsonArrayFrom } from 'kysely/helpers/postgres'
import { z } from 'zod'
import { Database } from './database.js'
import type { Tables } from './schema.js'

// The schemas are written out: Kysely's types are not there when the app runs. Leaving
// `password_hash` out of the response schema keeps it on the server.
const User = z.object({ id: z.number(), email: z.string(), name: z.string() })
const Note = z.object({ id: z.number(), text: z.string() })
const byId = z.object({ id: z.coerce.number().int().positive() })

const createUser = {
  body: z.object({ email: z.email(), name: z.string().min(1), password: z.string().min(8) }),
  response: User,
}
const getUser = { params: byId, response: User.extend({ notes: z.array(Note) }) }
const addNote = { params: byId, body: Note.pick({ text: true }), response: Note }

function hash(password: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`
}

// Sent after the commit, by the outbox. In memory here: with BullMQ it outlasts the process.
export const Welcome = createQueue('welcome', z.object({ userId: z.number() }), { attempts: 5 })

@Injectable()
export class WelcomeMail {
  private logger = inject(Logger)

  // In place of a mail: see the example mail.
  @Consume(Welcome)
  send({ userId }: { userId: number }, { id }: JobContext) {
    this.logger.info('Welcome', { userId, id })
  }
}

@Injectable()
export class UserService {
  private db = inject(Database).db
  private outbox = inject(Outbox)

  // A transaction: the user, the first note and the job that welcomes them are stored together, or none is.
  create({ password, ...input }: { email: string; name: string; password: string }) {
    return this.db.transaction().execute(async (trx) => {
      const user = await trx
        .insertInto('users')
        .values({ ...input, password_hash: hash(password) })
        .returningAll()
        .executeTakeFirstOrThrow()
      await this.addNote(user.id, `Welcome, ${user.name}`, trx)
      // Not `queues.add()`: the job is a row of the same transaction, and sent once that has committed.
      await this.outbox.in(trx).add(Welcome, { userId: user.id })
      return user
    })
  }

  // A user with their notes, in one query.
  find(id: number) {
    return this.db
      .selectFrom('users')
      .selectAll()
      .select((eb) =>
        jsonArrayFrom(
          eb
            .selectFrom('notes')
            .select(['notes.id', 'notes.text'])
            .whereRef('notes.user_id', '=', 'users.id')
            .orderBy('notes.id'),
        ).as('notes'),
      )
      .where('users.id', '=', id)
      .executeTakeFirst()
  }

  // Takes part in the caller's transaction when it is given one: a `Transaction` is a `Kysely`.
  addNote(userId: number, text: string, db: Kysely<Tables> = this.db) {
    return db
      .insertInto('notes')
      .values({ user_id: userId, text })
      .returning(['id', 'text'])
      .executeTakeFirstOrThrow()
  }
}

// In place of a real sign-in, which the examples auth-jwt and better-auth have: a token names
// the user. Every record below has an owner, and is looked up together with the caller.
const tokens = new Map([
  ['token-of-ada', 'ada@example.com'],
  ['token-of-bob', 'bob@example.com'],
])
export const Caller = callerKey<string>()
const signIn = () =>
  auth<string>({
    authenticator: () => ({
      challenge: 'Bearer',
      authenticate: (c) => tokens.get(c.req.header('authorization')?.replace(/^Bearer /, '') ?? ''),
    }),
  })

@Controller('users')
export class UserController {
  private users = inject(UserService)

  @Public()
  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return this.users.create(body) // the row has password_hash; the response schema removes it
  }

  @Get(':id', getUser)
  async get({ params }: Input<typeof getUser>, c: Context) {
    return this.own(params.id, c)
  }

  @Post(':id/notes', addNote)
  async addNote({ params, body }: Input<typeof addNote>, c: Context) {
    await this.own(params.id, c)
    return this.users.addNote(params.id, body.text)
  }

  // The caller's own record. Another user is a 404, as one that does not exist.
  private async own(id: number, c: Context) {
    const user = await this.users.find(id)
    if (user?.email !== Caller.get(c)) throw new NotFoundException(`No user with id ${id}`)
    return user
  }
}

export const options = {
  controllers: [UserController],
  providers: [WelcomeMail],
  plugins: [signIn(), queues(), kyselyOutbox({ db: (get) => get(Database).db })],
  guards: [SignedIn],
  requireGuards: true,
  health: true,
  // What the database refuses becomes an HTTP error here, once, and not in a `try` in
  // every service. Kysely passes the errors of `pg` on, with PostgreSQL's codes.
  mapError: databaseErrors({ users_email_unique: 'That email is already registered' }),
} satisfies AppOptions

export const buildApp = () => createApp(options)

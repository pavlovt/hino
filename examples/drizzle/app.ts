/**
 * Database: Drizzle on PostgreSQL without a repository layer: a provider for the connection,
 * routes typed by the tables, a transaction, and migrations by Drizzle Kit.
 *
 * Guide: docs/database.md
 *
 * Not like Nest: no `TypeOrmModule.forRoot()` or `forFeature()`, no `@InjectRepository()`,
 * no entity classes with decorators and no DTO class next to each entity. `Database` in
 * database.ts is an ordinary provider, a service takes `inject(Database).db`, and
 * `createInsertSchema(users)` is the DTO.
 */

import { randomBytes, scryptSync } from 'node:crypto'
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod'
import {
  type AppOptions,
  ConflictException,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  Public,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'
import { Database } from './database.js'
import { notes, users } from './schema.js'

// One table, several uses. schema.ts gives the migration and the query types; here the same
// tables give the routes' schemas, so validation, the response filter and OpenAPI follow
// the table. Leaving `passwordHash` out of the response schema keeps it on the server.
const User = createSelectSchema(users).omit({ passwordHash: true })
const Note = createSelectSchema(notes)
const byId = z.object({ id: z.coerce.number().int().positive() })

const createUser = {
  body: createInsertSchema(users)
    .pick({ email: true, name: true })
    .extend({ password: z.string().min(8) }),
  response: User,
}
const getUser = { params: byId, response: User.extend({ notes: z.array(Note) }) }
const addNote = { params: byId, body: createInsertSchema(notes).pick({ text: true }), response: Note }

function hash(password: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`
}

type Db = Database['db']
/** The database, or a transaction of it: what a method takes so that it can run in either. */
type Executor = Db | Parameters<Parameters<Db['transaction']>[0]>[0]

@Injectable()
export class UserService {
  private db = inject(Database).db

  // A transaction: the user and the first note are stored together, or neither is.
  create({ password, ...input }: { email: string; name: string; password: string }) {
    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ ...input, passwordHash: hash(password) })
        .returning()
      if (!user) throw new Error('The insert returned no row')
      await this.addNote(user.id, `Welcome, ${user.name}`, tx)
      return user
    })
  }

  // The relation from schema.ts: a user with their notes, in one query.
  find(id: number) {
    return this.db.query.users.findFirst({ where: { id }, with: { notes: true } })
  }

  // Takes part in the caller's transaction when it is given one.
  async addNote(userId: number, text: string, db: Executor = this.db) {
    const [note] = await db.insert(notes).values({ userId, text }).returning()
    return note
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
    return this.users.create(body) // the row has passwordHash; the response schema removes it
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

/** The PostgreSQL error code of a failed query. Drizzle wraps the driver's error as `cause`. */
function postgresCode(error: unknown): string | undefined {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ('code' in e && typeof e.code === 'string') return e.code
  }
}

export const options = {
  controllers: [UserController],
  plugins: [signIn()],
  guards: [SignedIn],
  requireGuards: true,
  health: true,
  // What the database refuses becomes an HTTP error here, once, and not in a `try` in
  // every service.
  mapError(error) {
    const code = postgresCode(error)
    if (code === '23505') return new ConflictException('That email is already registered') // unique
    if (code === '23503') return new NotFoundException('No such user') // foreign key
  },
} satisfies AppOptions

export const buildApp = () => createApp(options)

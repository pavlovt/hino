/**
 * Database: Prisma on PostgreSQL: a provider for the client, a transaction that methods share,
 * and the database's errors as HTTP errors, by Prisma's own codes.
 *
 * Guide: docs/orms.md
 *
 * Not like Nest: no `PrismaModule`. `Database` in database.ts is an ordinary provider, and a
 * service takes `inject(Database).db`. There is no `Repository` and no `paginate`: those are of
 * `hinojs/drizzle`.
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
  NotFoundException,
  Post,
  Public,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'
import { Database } from './database.js'
import { prismaErrors } from './errors.js'
import type { Prisma } from './generated/client.js'

// The schemas are written out: Prisma's types are not there when the app runs. Leaving
// `passwordHash` out of the response schema keeps it on the server.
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

@Injectable()
export class UserService {
  private db = inject(Database).db

  // A transaction: the user and the first note are stored together, or neither is.
  create({ password, ...input }: { email: string; name: string; password: string }) {
    return this.db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { ...input, passwordHash: hash(password) } })
      await this.addNote(user.id, `Welcome, ${user.name}`, tx)
      return user
    })
  }

  // A user with their notes, over the relation of schema.prisma.
  find(id: number) {
    return this.db.user.findUnique({ where: { id }, include: { notes: { orderBy: { id: 'asc' } } } })
  }

  // Takes part in the caller's transaction when it is given one: the client is a `TransactionClient` too.
  addNote(userId: number, text: string, db: Prisma.TransactionClient = this.db) {
    return db.note.create({ data: { userId, text } })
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

export const options = {
  controllers: [UserController],
  plugins: [signIn()],
  guards: [SignedIn],
  requireGuards: true,
  health: true,
  // What the database refuses becomes an HTTP error here, once, and not in a `try` in
  // every service.
  mapError: prismaErrors,
} satisfies AppOptions

export const buildApp = () => createApp(options)

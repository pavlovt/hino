/**
 * Repositories with hinojs/drizzle: insert, find and paginate without writing them per table,
 * one transaction across services, an event after commit, a version so that two edits cannot
 * undo each other, and each note only for its owner.
 *
 * A note belongs to who wrote it: every read and write of one has the caller in its `where`,
 * so a note of somebody else is a 404, the same as one that does not exist.
 *
 * Guide: docs/repositories.md. The same app without the layer: examples/drizzle.
 *
 * Not like Nest: no `TypeOrmModule.forFeature([User])`, no `@InjectRepository(User)` and no
 * `Repository<User>` in a constructor. The base class comes from `defineDatabase()` in
 * database.ts, and nothing is registered for a table.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod'
import {
  type AppOptions,
  Controller,
  createApp,
  createConfig,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Post,
  Public,
  UnauthorizedException,
} from 'hinojs'
import { callerKey, SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { databaseErrors } from 'hinojs/drizzle'
import { pageNumberQuery, pageOf, pageQuery, pagesOf } from 'hinojs/drizzle/zod'
import { createEvent, EventBus, events, OnEvent } from 'hinojs/events'
import type { Context } from 'hono'
import { sign } from 'hono/jwt'
import { z } from 'zod'
import { Repository } from './database.js'
import { notes, users } from './schema.js'

const User = createSelectSchema(users).omit({ passwordHash: true })
const Note = createSelectSchema(notes)
const byId = z.object({ id: z.coerce.number().int().positive() })

const register = {
  body: createInsertSchema(users)
    .pick({ email: true, name: true })
    .extend({ password: z.string().min(8) }),
  response: User,
}
// A page as a contract: `?limit=20&cursor=...` in, `{ items, nextCursor }` out.
// 20 to a page unless the client asks, and never more than 50.
const listNotes = { query: pageQuery({ default: 20, max: 50 }), response: pageOf(Note) }
// Numbered pages, for a screen that jumps to page 7: `?page=2&limit=20` in, a `total` out.
const numberedNotes = { query: pageNumberQuery(), response: pagesOf(Note) }
const getMe = { response: User.extend({ notes: z.array(Note) }) }
const login = { body: z.object({ email: z.email(), password: z.string() }) }
const addNote = { body: createInsertSchema(notes).pick({ text: true }), response: Note }
// An edit says which version of the note it read. If someone else changed it since, it is a 409.
const editNote = {
  params: byId,
  body: z.object({ text: z.string().min(1), version: z.number().int() }),
  response: Note,
}

export const UserRegistered = createEvent<{ id: number; email: string }>('user.registered')

function hash(password: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`
}

function matches(password: string, stored: string) {
  const [salt, key] = stored.split(':')
  const expected = Buffer.from(key ?? '', 'hex')
  return expected.length === 32 && timingSafeEqual(scryptSync(password, salt ?? '', 32), expected)
}

// No default: a secret that is written in the code is known to everyone who reads it.
export const AuthEnv = createConfig(z.object({ JWT_SECRET: z.string().min(32) }), { name: 'environment' })

interface Claims {
  sub: string
  exp: number
}

export const Caller = callerKey<Claims>()
// The id of the signed-in user. It comes from the signed token, never from the request.
const callerId = (c: Context) => Number(Caller.get(c).sub)

// Everything a service of one table needs is inherited. Add methods only for what is its own.
@Injectable()
export class NoteService extends Repository('notes', { version: 'version' }) {
  // Changes the note only while it still has the version that the caller read. A note that
  // someone else changed first throws a StaleRowError, which `databaseErrors()` makes a 409.
  async edit(userId: number, id: number, text: string, version: number) {
    // The owner is in the `where`, and a note never changes hands.
    await this.findOrThrow({ where: { id, userId } })
    const note = await this.update(id, { text }, { version })
    if (!note) throw new NotFoundException('No such note')
    return note
  }
}

@Injectable()
export class UserService extends Repository('users') {
  private notes = inject(NoteService)
  private bus = inject(EventBus)

  // One transaction for both tables: NoteService takes part without a `tx` argument.
  register({ password, ...input }: { email: string; name: string; password: string }) {
    return this.transaction(async () => {
      const user = await this.insert({ ...input, passwordHash: hash(password) })
      await this.notes.insert({ userId: user.id, text: `Welcome, ${user.name}` })
      // Not now: a listener must not hear of a user that is rolled back a moment later.
      this.afterCommit(() => this.bus.emit(UserRegistered, { id: user.id, email: user.email }))
      return user
    })
  }

  async byPassword(email: string, password: string) {
    const [user] = await this.findMany({ where: { email }, limit: 1 })
    return user && matches(password, user.passwordHash) ? user : undefined
  }

  // Drizzle's own query options, and a 404 when there is no such row.
  withNotes(id: number) {
    return this.findOrThrow({ where: { id }, with: { notes: true } })
  }
}

@Injectable()
export class Mailer {
  readonly sent: string[] = []

  @OnEvent(UserRegistered)
  welcome({ email }: { email: string }) {
    this.sent.push(email)
  }
}

@Controller('users')
export class UserController {
  private users = inject(UserService)
  private env = inject(AuthEnv)

  @Public()
  @Post('', register)
  register({ body }: Input<typeof register>) {
    return this.users.register(body) // the row has passwordHash; the response schema removes it
  }

  @Public()
  @Post('login', login)
  @HttpCode(200)
  async login({ body }: Input<typeof login>) {
    const user = await this.users.byPassword(body.email, body.password)
    if (!user) throw new UnauthorizedException('Wrong email or password')
    const exp = Math.floor(Date.now() / 1000) + 3600
    return { token: await sign({ sub: String(user.id), exp }, this.env.JWT_SECRET, 'HS256') }
  }

  // Not `/users/:id`: who may read a user is that user, so there is no id to ask with.
  @Get('me', getMe)
  me(_input: Input, c: Context) {
    return this.users.withNotes(callerId(c))
  }
}

@Controller('notes')
export class NoteController {
  private notes = inject(NoteService)

  @Get('', listNotes)
  list({ query }: Input<typeof listNotes>, c: Context) {
    return this.notes.paginate({ ...query, where: { userId: callerId(c) }, orderBy: 'id' })
  }

  @Get('numbered', numberedNotes)
  numbered({ query }: Input<typeof numberedNotes>, c: Context) {
    return this.notes.paginateByOffset({ ...query, where: { userId: callerId(c) }, orderBy: 'id' })
  }

  @Post('', addNote)
  add({ body }: Input<typeof addNote>, c: Context) {
    return this.notes.insert({ userId: callerId(c), text: body.text })
  }

  @Patch(':id', editNote)
  edit({ params, body }: Input<typeof editNote>, c: Context) {
    return this.notes.edit(callerId(c), params.id, body.text, body.version)
  }
}

export const options = {
  controllers: [UserController, NoteController],
  providers: [Mailer],
  plugins: [events(), jwtAuth<Claims>({ secret: () => inject(AuthEnv).JWT_SECRET, alg: 'HS256' })],
  guards: [SignedIn],
  requireGuards: true,
  health: true,
  // What the database refuses becomes an HTTP error here, once. A unique or foreign-key
  // violation is a 409 that names nothing; a constraint gets its own error by its name.
  mapError: databaseErrors({
    users_email_unique: 'That email is already registered',
    // A token of a user who was deleted since.
    notes_user_id_users_id_fkey: () => new UnauthorizedException('No such user'),
  }),
} satisfies AppOptions

export const buildApp = () => createApp(options)

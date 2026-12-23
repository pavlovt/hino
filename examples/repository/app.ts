/**
 * Repositories: `hinojs/drizzle`, a layer over Drizzle. A service extends `Repository('users')`
 * and has `findMany`, `getById`, `insert`, `paginate` and the rest for that table, a
 * transaction reaches every repository without a `tx` argument, and the database's errors
 * and a page have a contract. A note has a version, so two edits of it cannot undo each other.
 *
 * Guide: docs/repositories.md. The same app without the layer: examples/drizzle.
 *
 * Not like Nest: no `TypeOrmModule.forFeature([User])`, no `@InjectRepository(User)` and no
 * `Repository<User>` in a constructor. The base class comes from `defineDatabase()` in
 * database.ts, and nothing is registered for a table.
 */
import { randomBytes, scryptSync } from 'node:crypto'
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod'
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Post,
} from 'hinojs'
import { databaseErrors } from 'hinojs/drizzle'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { createEvent, EventBus, events, OnEvent } from 'hinojs/events'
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
const listUsers = { query: pageQuery(), response: pageOf(User) }
const getUser = { params: byId, response: User.extend({ notes: z.array(Note) }) }
const addNote = { params: byId, body: createInsertSchema(notes).pick({ text: true }), response: Note }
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

// Everything a service of one table needs is inherited. Add methods only for what is its own.
@Injectable()
export class NoteService extends Repository('notes', { version: 'version' }) {
  // Changes the note only while it still has the version that the caller read. A note that
  // someone else changed first throws a StaleRowError, which `databaseErrors()` makes a 409.
  async edit(id: number, text: string, version: number) {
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
  private notes = inject(NoteService)

  @Post('', register)
  register({ body }: Input<typeof register>) {
    return this.users.register(body) // the row has passwordHash; the response schema removes it
  }

  @Get('', listUsers)
  list({ query }: Input<typeof listUsers>) {
    return this.users.paginate({ ...query, orderBy: 'email' })
  }

  @Get(':id', getUser)
  get({ params }: Input<typeof getUser>) {
    return this.users.withNotes(params.id)
  }

  @Post(':id/notes', addNote)
  addNote({ params, body }: Input<typeof addNote>) {
    return this.notes.insert({ userId: params.id, text: body.text })
  }
}

@Controller('notes')
export class NoteController {
  private notes = inject(NoteService)

  @Patch(':id', editNote)
  edit({ params, body }: Input<typeof editNote>) {
    return this.notes.edit(params.id, body.text, body.version)
  }
}

export const options = {
  controllers: [UserController, NoteController],
  providers: [Mailer],
  plugins: [events()],
  health: true,
  // What the database refuses becomes an HTTP error here, once. A unique or foreign-key
  // violation is a 409 that names nothing; a constraint gets its own error by its name.
  mapError: databaseErrors({
    users_email_unique: 'That email is already registered',
    notes_user_id_users_id_fkey: () => new NotFoundException('No such user'),
  }),
} satisfies AppOptions

export const buildApp = () => createApp(options)

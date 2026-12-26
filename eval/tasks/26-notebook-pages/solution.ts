import { PGlite } from '@electric-sql/pglite'
import { defineRelations, sql } from 'drizzle-orm'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import {
  Controller,
  createApp,
  Delete,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  type OnApplicationBootstrap,
  Post,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { databaseErrors, defineDatabase } from 'hinojs/drizzle'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import type { Context } from 'hono'
import { z } from 'zod'

export interface Deps {
  users: Record<string, string>
}
interface User {
  name: string
}
const Caller = callerKey<User>()

const notes = pgTable('notes', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  owner: text().notNull(),
  title: text().notNull(),
  text: text().notNull(),
})
const relations = defineRelations({ notes })
const { Database, Repository } = defineDatabase(relations, () => drizzle({ client: new PGlite(), relations }))

@Injectable()
class Tables implements OnApplicationBootstrap {
  private database = inject(Database)

  async onApplicationBootstrap() {
    await this.database.db.execute(sql`
      create table notes (
        id integer primary key generated always as identity,
        owner text not null,
        title text not null,
        text text not null,
        constraint notes_owner_title_unique unique (owner, title)
      )`)
  }
}

@Injectable()
class Notes extends Repository('notes') {
  page(
    owner: string,
    { q, ...page }: { q?: string | undefined; limit: number; cursor?: string | undefined },
  ) {
    const title = q === undefined ? {} : { title: { ilike: `%${q.replace(/[\\%_]/g, '\\$&')}%` } }
    return this.paginate({ ...page, direction: 'desc', where: { owner, ...title } })
  }
  async of(owner: string, id: number) {
    const note = await this.findFirst({ where: { id, owner } })
    if (!note) throw new NotFoundException('No such note')
    return note
  }
}

const Note = z.object({ id: z.number(), title: z.string(), text: z.string() })
const add = { body: z.object({ title: z.string().min(1), text: z.string() }), response: Note }
const list = {
  query: pageQuery({ default: 20, max: 50 }).extend({ q: z.string().optional() }),
  response: pageOf(Note.omit({ text: true })),
}
const one = { params: z.object({ id: z.coerce.number().int() }) }

@Controller('notes')
class NoteController {
  private notes = inject(Notes)

  @Post('', add)
  add({ body }: Input<typeof add>, c: Context) {
    return this.notes.insert({ ...body, owner: Caller.get(c).name })
  }
  @Get('', list)
  list({ query }: Input<typeof list>, c: Context) {
    return this.notes.page(Caller.get(c).name, query)
  }
  @Get(':id', { ...one, response: Note })
  get({ params }: Input<typeof one>, c: Context) {
    return this.notes.of(Caller.get(c).name, params.id)
  }
  @Delete(':id', one)
  async remove({ params }: Input<typeof one>, c: Context) {
    const { id } = await this.notes.of(Caller.get(c).name, params.id)
    await this.notes.delete(id)
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [NoteController],
    providers: [Tables],
    plugins: [
      auth<User>({
        authenticator: () => ({
          authenticate(c) {
            const name = users.get(c.req.header('authorization')?.replace('Bearer ', '') ?? '')
            return name === undefined ? null : { name }
          },
        }),
      }),
    ],
    guards: [SignedIn],
    mapError: databaseErrors({ notes_owner_title_unique: 'You have a note with this title' }),
  })
}

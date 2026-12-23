// What the application is for: a signed-in user's own notes.
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod'
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
} from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'
import { Repository } from './database.js'
import { notes } from './schema.js'
import { Session } from './session.js'

const Note = createSelectSchema(notes).omit({ userId: true })
const list = { response: z.array(Note) }
const add = { body: createInsertSchema(notes).pick({ text: true }), response: Note }
const remove = { params: z.object({ id: z.coerce.number().int().positive() }) }

@Injectable()
export class NoteService extends Repository('notes') {
  of(userId: string) {
    return this.findMany({ where: { userId }, orderBy: { id: 'desc' } })
  }

  // Another user's note is "not found", and not "forbidden": its id says nothing to a stranger.
  async removeOwn(id: number, userId: string) {
    if (!(await this.exists({ id, userId }))) throw new NotFoundException(`No note with id ${id}`)
    await this.delete(id)
  }
}

// No @UseGuards() here: the app's `guards` protect every route that is not @Public().
@Controller('notes')
export class NoteController {
  private notes = inject(NoteService)

  @Get('', list)
  list(_input: Input<typeof list>, c: Context) {
    return this.notes.of(Session.get(c).user.id)
  }

  @Post('', add)
  add({ body }: Input<typeof add>, c: Context) {
    // The owner is the session's user, never a field of the request.
    return this.notes.insert({ userId: Session.get(c).user.id, text: body.text })
  }

  @Delete(':id', remove)
  @HttpCode(204)
  async remove({ params }: Input<typeof remove>, c: Context) {
    await this.notes.removeOwn(params.id, Session.get(c).user.id)
  }
}

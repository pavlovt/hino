/**
 * Controllers and routes: paths, what a handler returns, status codes, headers, redirects.
 *
 * Guide: docs/controllers.md
 *
 * Not like Nest: there are no parameter decorators, so no `@Param('id')`, `@Body()` or
 * `@Req()`. A handler takes one `input` object and the Hono context. There is no `@Module`:
 * a controller is listed in `createApp({ controllers })` and that is all.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  Delete,
  Get,
  Header,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  Put,
  Redirect,
} from 'hinojs'
import type { Context } from 'hono'

interface Note {
  id: number
  text: string
}

@Injectable()
export class NoteStore {
  private notes = new Map<number, Note>([[1, { id: 1, text: 'Read the guide' }]])
  private nextId = 2

  all = () => [...this.notes.values()]
  find = (id: number) => this.notes.get(id)
  remove = (id: number) => this.notes.delete(id)

  save(text: string, id = this.nextId++): Note {
    const note = { id, text }
    this.notes.set(id, note)
    return note
  }
}

@Controller('notes')
export class NoteController {
  private notes = inject(NoteStore)

  // An object or an array is sent as JSON with status 200.
  @Get()
  list() {
    return this.notes.all()
  }

  // Hono path syntax. Without a schema, `params` holds strings.
  @Get(':id{[0-9]+}')
  get({ params }: Input) {
    const note = this.notes.find(Number(params.id))
    if (!note) throw new NotFoundException(`No note with id ${params.id}`)
    return note
  }

  // @Post answers 201. The second argument is the Hono context: read the request from it.
  // A body is usually declared with a schema instead; see examples/validation.
  @Post()
  async create(_input: Input, c: Context) {
    const { text } = await c.req.json<{ text: string }>()
    return this.notes.save(text)
  }

  @Put(':id{[0-9]+}')
  @HttpCode(202)
  async replace({ params }: Input, c: Context) {
    const { text } = await c.req.json<{ text: string }>()
    return this.notes.save(text, Number(params.id))
  }

  // A handler that returns nothing answers 204 No Content.
  @Delete(':id{[0-9]+}')
  remove({ params }: Input) {
    this.notes.remove(Number(params.id))
  }

  // A string is sent as text/plain.
  @Get('export')
  @Header('content-disposition', 'attachment; filename="notes.txt"')
  export() {
    return this.notes
      .all()
      .map((note) => note.text)
      .join('\n')
  }

  @Get('first')
  @Redirect('/notes/1')
  first() {}

  // A Response is sent as it is, so everything Hono's context can build is available.
  @Get('count')
  count(_input: Input, c: Context) {
    return c.json({ count: this.notes.all().length }, 200, { 'cache-control': 'max-age=60' })
  }
}

export const options = { controllers: [NoteController] } satisfies AppOptions

export const buildApp = () => createApp(options)

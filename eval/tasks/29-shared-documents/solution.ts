import {
  Controller,
  createApp,
  Delete,
  EventLog,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  Put,
  Sse,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import type { Context } from 'hono'
import { z } from 'zod'

export interface Deps {
  users: Record<string, string>
}
interface User {
  name: string
}
const Caller = callerKey<User>()

const Role = z.enum(['reader', 'writer'])
const Document = z.object({
  id: z.number(),
  title: z.string(),
  text: z.string(),
  version: z.number(),
  owner: z.string(),
})
interface Reader {
  name: string
  /** Aborted when the access is taken away. */
  access: AbortController
}
type Stored = z.infer<typeof Document> & {
  people: Map<string, z.infer<typeof Role>>
  changes: EventLog<{ version: number; by: string }>
  readers: Set<Reader>
}

@Injectable()
class Documents {
  private rows = new Map<number, Stored>()

  add(owner: string, input: { title: string; text: string }) {
    const document: Stored = {
      id: this.rows.size + 1,
      ...input,
      version: 1,
      owner,
      people: new Map(),
      changes: new EventLog({ size: 100 }),
      readers: new Set(),
    }
    this.rows.set(document.id, document)
    return document
  }
  /** The document, for one who may do this with it. */
  for(name: string, id: number, need: 'reader' | 'writer' | 'owner') {
    const document = this.rows.get(id)
    const role = document?.owner === name ? 'owner' : document?.people.get(name)
    if (!document || !role) throw new NotFoundException('No such document')
    const rank = ['reader', 'writer', 'owner']
    if (rank.indexOf(role) < rank.indexOf(need)) throw new ForbiddenException(`Only for a ${need}`)
    return document
  }
  change(name: string, id: number, from: string | undefined, input: { title: string; text: string }) {
    const document = this.for(name, id, 'writer')
    if (from === undefined) throw new HttpException('If-Match is missing', 428)
    if (from !== `"${document.version}"`) throw new HttpException('The document has changed', 412)
    Object.assign(document, input, { version: document.version + 1 })
    document.changes.add({ version: document.version, by: name }, 'changed')
    return document
  }
  remove(owner: string, id: number, name: string) {
    const document = this.for(owner, id, 'owner')
    document.people.delete(name)
    for (const reader of document.readers)
      if (reader.name === name && name !== document.owner) reader.access.abort()
  }
}

const write = { title: z.string().min(1), text: z.string() }
const byId = z.object({ id: z.coerce.number().int() })
const add = { body: z.object(write), response: Document }
const one = { params: byId }
const change = {
  params: byId,
  headers: z.object({ 'if-match': z.string().optional() }),
  body: z.object(write),
  response: Document,
}
const person = { params: byId.extend({ name: z.string() }) }
const share = { ...person, body: z.object({ role: Role }) }

@Controller('documents')
class DocumentController {
  private documents = inject(Documents)

  @Post('', add)
  add({ body }: Input<typeof add>, c: Context) {
    return this.documents.add(Caller.get(c).name, body)
  }
  @Get(':id', { ...one, response: Document })
  get({ params }: Input<typeof one>, c: Context) {
    const document = this.documents.for(Caller.get(c).name, params.id, 'reader')
    c.header('etag', `"${document.version}"`)
    return document
  }
  @Put(':id', change)
  change({ params, headers, body }: Input<typeof change>, c: Context) {
    return this.documents.change(Caller.get(c).name, params.id, headers['if-match'], body)
  }
  @Put(':id/people/:name', share)
  @HttpCode(204)
  share({ params, body }: Input<typeof share>, c: Context) {
    this.documents.for(Caller.get(c).name, params.id, 'owner').people.set(params.name, body.role)
  }
  @Delete(':id/people/:name', person)
  remove({ params }: Input<typeof person>, c: Context) {
    this.documents.remove(Caller.get(c).name, params.id, params.name)
  }

  @Get(':id/changes', one)
  @Sse()
  async *changes({ params, signal }: Input<typeof one>, c: Context) {
    const { name } = Caller.get(c)
    const { changes, readers } = this.documents.for(name, params.id, 'reader')
    const reader = { name, access: new AbortController() }
    readers.add(reader)
    try {
      yield* changes.read(undefined, AbortSignal.any([signal, reader.access.signal]))
    } finally {
      readers.delete(reader)
    }
  }
}

export async function build(deps: Deps) {
  const users = new Map(Object.entries(deps.users))
  return createApp({
    controllers: [DocumentController],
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
  })
}

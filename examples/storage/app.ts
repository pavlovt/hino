/**
 * File storage: an upload is streamed into the store and given back as a download. Here the
 * store is a folder of the disk; with `s3Storage()` the rest of the code stays as it is.
 *
 * Guide: docs/storage.md
 *
 * Not like Nest: no multer storage engine and no `StreamableFile`. A service injects `Storage`
 * and calls `put`, `get` and `delete` with a key that the application made. The name and the
 * type that a client sends are claims: the name is only shown, and the file is sent back as a
 * download that a browser does not look into.
 */
import { randomUUID } from 'node:crypto'
import {
  type AppOptions,
  BadRequestException,
  BodyLimit,
  Controller,
  Delete,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
} from 'hinojs'
import { ApiBody } from 'hinojs/openapi'
import { diskStorage, Storage, storage } from 'hinojs/storage'
import { type UploadFile, uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'
import { z } from 'zod'

const MiB = 1024 * 1024

interface Document {
  id: string
  /** The client's name for it. For people to read: no key is made from it. */
  name: string
}

@Injectable()
export class Documents {
  readonly #files = inject(Storage)
  /** Stands for a table of the database. */
  readonly #documents = new Map<string, Document>()

  async add(part: UploadFile): Promise<Document> {
    const id = randomUUID()
    // Read as it is stored. A file over the limit fails the stream, and then nothing is stored.
    await this.#files.put(`documents/${id}`, part.stream, { contentType: typeOf(part.contentType) })
    const document = { id, name: part.filename || 'document' }
    this.#documents.set(id, document)
    return document
  }

  async open(id: string) {
    const document = this.#documents.get(id)
    const file = document && (await this.#files.get(`documents/${id}`))
    if (!file) throw new NotFoundException('No such document')
    return { ...file, name: document.name }
  }

  async remove(id: string): Promise<void> {
    if (!this.#documents.delete(id)) throw new NotFoundException('No such document')
    await this.#files.delete(`documents/${id}`)
  }
}

/**
 * The type of an upload is any text that the client chose, and `put` throws for one that is no
 * header value. What does not look like a content type is kept as bytes.
 */
const typeOf = (claim: string) =>
  /^[\w.+-]{1,100}\/[\w.+-]{1,100}$/.test(claim) ? claim : 'application/octet-stream'

const byId = { params: z.object({ id: z.uuid() }) }

const attachment = (name: string) =>
  `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`

@Controller('documents')
export class DocumentController {
  readonly #documents = inject(Documents)

  // No `body` schema: that would read the file into memory first.
  @Post()
  @BodyLimit(101 * MiB) // the whole form, so a little more than the file
  @ApiBody({ schema: z.object({ file: z.file() }) })
  async add(_input: Input, c: Context) {
    for await (const part of uploadParts(c, { maxFileSize: 100 * MiB, maxFiles: 1 })) {
      // `return await`: leaving the loop closes the request, so the file has to be stored by then.
      if (part.kind === 'file' && part.name === 'file') return await this.#documents.add(part)
    }
    throw new BadRequestException('The form has no file in the field "file"')
  }

  @Get(':id', byId)
  async download({ params }: Input<typeof byId>, c: Context) {
    const file = await this.#documents.open(params.id)
    return c.body(file.stream, 200, {
      'content-type': file.contentType,
      'content-length': String(file.size),
      // Saved and not opened, and not guessed at: the type is only what the client said.
      'content-disposition': attachment(file.name),
      'x-content-type-options': 'nosniff',
    })
  }

  @Delete(':id', byId)
  async remove({ params }: Input<typeof byId>) {
    await this.#documents.remove(params.id)
  }
}

export const options = (folder: string) =>
  ({
    controllers: [DocumentController],
    providers: [Documents],
    plugins: [storage({ adapter: diskStorage(folder) })],
  }) satisfies AppOptions

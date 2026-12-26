/**
 * Uploads: a small file checked by the route's schema, a large one streamed to disk without
 * holding it in memory, and both sent back in a way that a browser cannot be tricked with.
 *
 * Guide: docs/uploads.md
 *
 * Not like Nest: no `FileInterceptor`, no `@UploadedFile()`, no `ParseFilePipe` and no multer.
 * A small file is a field of the `body` schema, `z.file()`. A large one is read in the handler
 * with `uploadParts(c, limits)`. What the client says about a file, its name and its type, is
 * a claim: the name is only ever shown, and the type is read from the content.
 */

import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  type AppOptions,
  BadRequestException,
  BodyLimit,
  Controller,
  createToken,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { ApiBody } from 'hinojs/openapi'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'
import { z } from 'zod'

const MiB = 1024 * 1024

/** The folder of the files. Not one that a web server serves by itself. */
export const UploadFolder = createToken<string>('UploadFolder')

/** What a file is, by its first bytes. Only what the app takes is known here. */
function typeOf(head: Uint8Array): string | undefined {
  const text = Buffer.from(head).toString('latin1')
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (text.slice(4, 8) === 'ftyp') return 'video/mp4'
  return undefined
}

export interface StoredFile {
  id: string
  /** The client's name for it. For people to read: no path is made from it. */
  name: string
  type: string
}

// In place of a real sign-in, which the examples auth-jwt and better-auth have: a token names
// the user. Every record below has an owner, and is looked up together with the caller.
const tokens = new Map([
  ['token-of-ada', 'ada'],
  ['token-of-bob', 'bob'],
])
export const Caller = callerKey<string>()
const signIn = () =>
  auth<string>({
    authenticator: () => ({
      challenge: 'Bearer',
      authenticate: (c) => tokens.get(c.req.header('authorization')?.replace(/^Bearer /, '') ?? ''),
    }),
  })

@Injectable()
export class FileStore {
  readonly #folder = inject(UploadFolder)
  /** Stands for a table of the database. */
  readonly #files = new Map<string, StoredFile & { owner: string }>()

  /** Writes the content, and keeps it only when all of it has come and it is what is allowed. */
  async save(
    owner: string,
    name: string,
    content: ReadableStream<Uint8Array>,
    allowed: string[],
  ): Promise<StoredFile> {
    const id = randomUUID()
    const part = join(this.#folder, `${id}.part`)
    await mkdir(this.#folder, { recursive: true })
    try {
      // Fails when the file is too large or the client goes away, so half a file never stays.
      await pipeline(content, createWriteStream(part, { flags: 'wx' }))
      const type = typeOf(await this.#head(part))
      if (!type || !allowed.includes(type)) {
        throw new BadRequestException(`The content of the file is not ${allowed.join(' or ')}`)
      }
      await rename(part, join(this.#folder, id))
      const file = { id, name, type }
      this.#files.set(id, { ...file, owner })
      return file
    } catch (error) {
      await rm(part, { force: true })
      throw error
    }
  }

  async #head(path: string): Promise<Uint8Array> {
    const file = await open(path)
    try {
      const { buffer, bytesRead } = await file.read(new Uint8Array(12), 0, 12, 0)
      return buffer.subarray(0, bytesRead)
    } finally {
      await file.close()
    }
  }

  /** A file of somebody else is not found. */
  find(id: string, owner: string): StoredFile {
    const file = this.#files.get(id)
    if (file?.owner !== owner) throw new NotFoundException('No such file')
    return file
  }

  content(file: StoredFile): ReadableStream<Uint8Array> {
    return Readable.toWeb(createReadStream(join(this.#folder, file.id))) as ReadableStream<Uint8Array>
  }
}

const picture = {
  body: z.object({
    title: z.string().min(1),
    // The type is what the client says. `FileStore` looks at the content as well.
    picture: z
      .file()
      .max(2 * MiB, 'At most 2 MB')
      .mime(['image/png', 'image/jpeg']),
  }),
}

const byId = { params: z.object({ id: z.uuid() }) }

// Characters that turn the direction of a text can make "exe" look as if it were not the end.
const shown = (name: string) => name.replace(/[\p{Cs}\u202A-\u202E\u2066-\u2069]/gu, '_')

@Controller()
export class FileController {
  readonly #files = inject(FileStore)

  // A small file, held in memory: a field of the body like any other.
  @Post('pictures', picture)
  @BodyLimit(3 * MiB) // the whole form, so a little more than the file. The default is 1 MiB
  async addPicture({ body }: Input<typeof picture>, c: Context) {
    const { picture: file, title } = body
    return {
      title,
      ...(await this.#files.save(Caller.get(c), file.name, file.stream(), ['image/png', 'image/jpeg'])),
    }
  }

  // A large file, written to disk as it arrives. No `body` schema: that would read it first.
  @Post('videos')
  @BodyLimit(2 * 1024 * MiB)
  @ApiBody({ schema: z.object({ video: z.file().mime('video/mp4') }) })
  async addVideo(_input: Input, c: Context) {
    for await (const part of uploadParts(c, { maxFileSize: 2000 * MiB, maxFiles: 1 })) {
      if (part.kind === 'file' && part.name === 'video') {
        // `return await`: leaving the loop closes the request, so the file has to be done by then.
        return await this.#files.save(Caller.get(c), part.filename ?? 'video', part.stream, ['video/mp4'])
      }
    }
    throw new BadRequestException('The form has no file in the field "video"')
  }

  @Get('files/:id', byId)
  download({ params }: Input<typeof byId>, c: Context) {
    const file = this.#files.find(params.id, Caller.get(c))
    return c.body(this.#files.content(file), 200, {
      // The type that the app found, and the browser is told not to look for another.
      'content-type': file.type,
      'x-content-type-options': 'nosniff',
      // Saved and not opened, so a file never runs as a page of this site.
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(shown(file.name)).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
    })
  }
}

export const options = (folder: string) =>
  ({
    controllers: [FileController],
    providers: [{ provide: UploadFolder, useValue: folder }],
    plugins: [signIn()],
    guards: [SignedIn],
    requireGuards: true,
  }) satisfies AppOptions

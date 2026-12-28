// Large uploads: the parts of a multipart body as they arrive, without holding a file in memory.
// @fastify/busboy finds the parts, which hostile input makes the hard half. This is the bridge
// from the request's stream to an async iterator, and the one place where everything ends:
// a limit, a client that went away, a form that is cut short, a handler that stops early.
import type { Readable } from 'node:stream'
import { Busboy, type BusboyInstance } from '@fastify/busboy'
import type { Context } from 'hono'
import { discard } from '../http/discard.js'
import {
  BadRequestException,
  HttpException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '../http/exceptions.js'
import { ownBody } from './own-body.js'

/** A content type, with its parameters if it has some, that can be a header or be stored. */
const TYPE = /^(?=.{3,255}$)[\w!#$&^.+-]+\/[\w!#$&^.+-]+(?: *;[ -~]*)?$/

/** What {@link uploadParts} accepts. Passing one of these is answered with `413`. */
export interface UploadLimits {
  /** The largest file, in bytes. `Infinity` leaves it to the route's body limit. */
  maxFileSize: number
  /** How many files, with the file inputs that were left empty. Default 10. */
  maxFiles?: number
  /** How many fields that are not files. Default 100. */
  maxFields?: number
  /** The largest field that is not a file, in bytes. Such a field is held in memory. Default 64 KiB. */
  maxFieldSize?: number
  /**
   * How many bytes of the headers of one part are read. Default 8 KiB. What is over is not
   * read, and does not refuse the request.
   */
  maxHeaderSize?: number
}

/** A field of the form that is not a file. */
export interface UploadField {
  readonly kind: 'field'
  readonly name: string
  readonly value: string
}

/** A file of the form, whose content is still arriving. */
export interface UploadFile {
  readonly kind: 'file'
  /** The name of the form's field. */
  readonly name: string
  /**
   * What the client calls the file, without folders. A claim, and any text at all: keep it to
   * show it, and never make a path from it. Empty when the client sent a file without a name,
   * `undefined` when it named none and only the content type says that this is a file.
   */
  readonly filename: string | undefined
  /**
   * What the client says the file is. A claim too: look at the first bytes of the content.
   * `application/octet-stream` when it said nothing, or something that is no content type.
   */
  readonly contentType: string
  /**
   * The content. It is read from the connection as fast as you read it here. It fails when the
   * file is too large or the client goes away, so a file is complete only when its stream has
   * ended without an error.
   */
  readonly stream: ReadableStream<Uint8Array>
}

export type UploadPart = UploadField | UploadFile

const noop = () => {}

/** Stops a limit that would limit nothing: the parser compares a count with `===`. */
function checkLimits(limits: UploadLimits): void {
  for (const name of ['maxFileSize', 'maxFieldSize', 'maxHeaderSize', 'maxFiles', 'maxFields'] as const) {
    const value = limits[name]
    if (value === undefined && name !== 'maxFileSize') continue
    const count = name === 'maxFiles' || name === 'maxFields'
    if (
      typeof value === 'number' &&
      value >= 0 &&
      (!count || value === Infinity || Number.isInteger(value))
    ) {
      continue
    }
    throw new TypeError(
      `hino: uploadParts(): \`${name}\` is ${value}. It is a ${count ? 'whole number' : 'number of bytes'}, ` +
        'at least 0, or `Infinity`.',
    )
  }
}

/**
 * The parts of a `multipart/form-data` request, in the order they arrive:
 *
 * `for await (const part of uploadParts(c, { maxFileSize: 2 * 1024 ** 3 }))`
 *
 * Read a file's `stream` to its end inside the loop, with `await`: the next part is behind it,
 * and leaving the loop closes the request. A file that you do not read is skipped, and so is a
 * part without a valid `Content-Disposition`. For a route without a `body` schema, which would read the form first, and
 * with a `@BodyLimit()` as large as the whole request may be. Needs `@fastify/busboy`.
 */
export async function* uploadParts(
  c: Context,
  limits: UploadLimits,
): AsyncGenerator<UploadPart, void, undefined> {
  checkLimits(limits)
  const { maxFileSize, maxFiles = 10, maxFields = 100, maxFieldSize = 64 * 1024 } = limits
  const type = c.req.header('content-type') ?? ''
  if (!/^multipart\/form-data\s*(?:;|$)/i.test(type)) {
    throw new UnsupportedMediaTypeException('This route takes multipart/form-data')
  }
  const { raw } = c.req
  // Before anything asks for `raw.body`, which would make the web streams that this saves.
  const take = ownBody(c)
  if (!take && (raw.bodyUsed || raw.body?.locked)) {
    throw new Error(
      'hino: uploadParts() found the request body read already. Remove the `body` schema of the route, ' +
        'and whatever else reads the body in front of the handler.',
    )
  }
  let parser: BusboyInstance
  try {
    parser = new Busboy({
      headers: { 'content-type': type },
      // The whole name: `filenameOf` tells an empty one from one that is only folders.
      preservePath: true,
      limits: {
        fileSize: maxFileSize,
        files: maxFiles,
        fields: maxFields,
        fieldSize: maxFieldSize,
        parts: maxFiles + maxFields,
        headerSize: limits.maxHeaderSize ?? 8 * 1024,
      },
    })
  } catch (cause) {
    throw notAForm(cause)
  }
  const reader = take ? take() : raw.body?.getReader()
  if (!reader) throw notAForm()

  let arrived: UploadPart[] = []
  let next = 0
  const open = new Set<Readable>()
  let ended = false
  let failure: { error: unknown } | undefined
  let wake = noop

  /**
   * The one way out before the end: the files and the iterator learn of it, and what is left of
   * the body is read and dropped.
   */
  const fail = (error: unknown) => {
    if (ended || failure) return
    failure = { error }
    for (const file of open) file.destroy(error as Error)
    void discard(reader)
    wake()
  }
  const add = (part: UploadPart) => {
    arrived.push(part)
    wake()
  }
  const refuse = (detail: string) => fail(new PayloadTooLargeException(detail))

  parser.on('file', (name = '', file, filename, _encoding, contentType) => {
    // Raised when `fail` destroys the file, and by the parser when the form ends inside it.
    file.on('error', (cause) => fail(notAForm(cause)))
    // Behind a refusal in the same piece of the body: `fail` has closed the files it knew, and
    // nobody will read this one.
    if (failure) return void file.destroy()
    open.add(file)
    file.on('close', () => open.delete(file))
    file.on('limit', () => refuse(`The file in "${name}" may be ${maxFileSize} bytes at most`))
    add({
      kind: 'file',
      name,
      filename: filenameOf(filename),
      contentType: TYPE.test(contentType) ? contentType : 'application/octet-stream',
      stream: streamOf(file, () => failure?.error),
    })
  })
  parser.on('field', (name = '', value, _nameCut, cut) => {
    if (cut) refuse(`The field "${name}" may be ${maxFieldSize} bytes at most`)
    else add({ kind: 'field', name, value })
  })
  parser.on('filesLimit', () => refuse(`The form may have ${maxFiles} files at most`))
  parser.on('fieldsLimit', () => refuse(`The form may have ${maxFields} fields at most`))
  parser.on('partsLimit', () => refuse(`The form may have ${maxFiles + maxFields} parts at most`))
  parser.on('error', (cause) => fail(notAForm(cause)))
  parser.on('finish', () => {
    ended = true
    wake()
  })

  const pump = async () => {
    while (!failure) {
      const { done, value } = await reader.read()
      // It may have failed while this was waited for. `discard` drops what comes after this piece.
      if (failure) return
      if (done) return void parser.end()
      // Calls back when the files in the chunk have been read: this is the back pressure.
      await new Promise<void>((done) => parser.write(value, () => done()))
    }
  }
  pump().catch((cause) =>
    // The body limit has its own answer. Anything else is a connection that broke.
    fail(
      cause instanceof HttpException ? cause : new BadRequestException('The upload was cut short', { cause }),
    ),
  )

  try {
    while (true) {
      if (failure) throw failure.error
      if (next < arrived.length) {
        // By index: a chunk may hold very many parts, and `shift()` moves all that are left.
        const part = await chosen(arrived[next++]!)
        if (!part) continue
        yield part
        // Not read, or left before its end. One that is being read is waited for.
        if (part.kind === 'file' && !part.stream.locked) await part.stream.cancel().catch(noop)
      } else if (ended) return
      else {
        arrived = []
        next = 0
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    }
  } finally {
    // Only a file that is still being read gets to see this.
    fail(
      new Error(
        'hino: the loop over uploadParts() was left while a file of it was still being read. ' +
          'Wait for the file inside the loop: `return await save(part.stream)`.',
      ),
    )
  }
}

const notAForm = (cause?: unknown) =>
  new BadRequestException('Request body is not a valid form', cause === undefined ? {} : { cause })

/** The last segment of the name: some clients send the whole path. */
const filenameOf = (filename: string | undefined) => filename?.split(/[\\/]/).pop()

/**
 * The part, or nothing for a file input that was left empty: browsers send it as a file without
 * a name and content. A file that has content is one, whatever its name.
 */
async function chosen(part: UploadPart): Promise<UploadPart | undefined> {
  if (part.kind === 'field' || part.filename !== '') return part
  const reader = part.stream.getReader()
  let first: Awaited<ReturnType<typeof reader.read>> | undefined = await reader.read()
  if (first.done) return undefined
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const { done, value } = first ?? (await reader.read())
        first = undefined
        if (done) controller.close()
        else controller.enqueue(value)
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  )
  return { ...part, stream }
}

/**
 * A file of the parser as a web stream. Not `Readable.toWeb()`: cancelling that destroys the
 * file, and the parser would wait for ever for its end. Here what is left of it is skipped.
 */
function streamOf(file: Readable, reason: () => unknown): ReadableStream<Uint8Array> {
  let over = false
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        file.on('data', (chunk: Uint8Array) => {
          if (over) return
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
          file.pause()
        })
        file.on('end', () => {
          if (!over) controller.close()
          over = true
        })
        file.on('error', () => {
          if (!over) controller.error(reason())
          over = true
        })
        file.pause()
      },
      pull: () => void file.resume(),
      cancel() {
        over = true
        file.resume()
      },
    },
    { highWaterMark: 0 },
  )
}

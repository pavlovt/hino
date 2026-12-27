// What every store of files has in common: the one rule for a key, the checks in front of an
// adapter, and the reading of a body that everything that stores one needs.

import { providedBy } from '../di/decorators.js'

/** What {@link Storage.put} takes. A string is stored as UTF-8. */
export type StorageBody = ReadableStream<Uint8Array> | Uint8Array | string

/** A stored file. Read `stream` to its end or cancel it: it may hold a connection. */
export interface StoredFile {
  readonly stream: ReadableStream<Uint8Array>
  /** In bytes. */
  readonly size: number
  /** What was said when it was stored. For an upload, that is the client's claim. */
  readonly contentType: string
}

export interface PutOptions {
  contentType: string
}

export interface SignDownloadOptions {
  /**
   * For how long the URL works, in milliseconds: from 1000 to 7 days, rounded down to whole
   * seconds.
   */
  expiresIn: number
  /** What the browser calls the file that it saves. Any text, such as the name of an upload. */
  filename?: string
}

export interface SignUploadOptions {
  /**
   * For how long the URL works, in milliseconds: from 1000 to 7 days, rounded down to whole
   * seconds.
   */
  expiresIn: number
  /** The only content type that the store takes through this URL. */
  contentType: string
  /**
   * The size of the file in bytes, at least 1. The store takes this many and no other number, so
   * the client says it first, and the application checks it against its largest.
   */
  size: number
}

/** What a client needs to send a file to the store: `fetch(url, { method, headers, body: file })`. */
export interface SignedUpload {
  readonly url: string
  readonly method: 'PUT'
  readonly headers: Readonly<Record<string, string>>
}

/**
 * A place where files are kept. `Storage` checks the key and the options before it calls one.
 * An adapter that cannot sign a URL leaves the two methods for it out.
 */
export interface StorageAdapter {
  /** Stores all of the body under the key, or, when that fails, nothing of it. */
  put(key: string, body: ReadableStream<Uint8Array> | Uint8Array, options: PutOptions): Promise<void>
  /** The file of a key, or `undefined` when there is none. */
  get(key: string): Promise<StoredFile | undefined>
  /** Removes the file. Without one, there is nothing to do. */
  delete(key: string): Promise<void>
  signDownload?(key: string, options: SignDownloadOptions): Promise<string>
  signUpload?(key: string, options: SignUploadOptions): Promise<SignedUpload>
}

/** As long as a file name may be on a disk, with room to spare. */
const MAX_KEY = 200
const MAX_EXPIRES = 7 * 24 * 60 * 60 * 1000
/** The most that S3 takes in one request, which a signed upload is. */
const MAX_SIGNED_SIZE = 5 * 1024 ** 3

/** No dot at either end: that leaves out `.`, `..`, hidden files and names that Windows changes. */
const SEGMENT = /^[A-Za-z0-9_-](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/
/** Windows keeps these for devices, with any extension. */
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/

/**
 * Throws for a key that is not allowed. It is a list of what may be, the same for every adapter:
 * what a test stores in memory can be stored on a disk and in S3. A capital counts as two of the
 * 200, because that is what it takes in the name of a file on the disk.
 */
export function checkKey(key: string): void {
  if (
    typeof key !== 'string' ||
    key.length + (key.match(/[A-Z]/g)?.length ?? 0) > MAX_KEY ||
    !key.split('/').every((segment) => SEGMENT.test(segment) && !DEVICE.test(segment.toLowerCase()))
  ) {
    const shown = JSON.stringify(String(key).slice(0, 80))
    throw new Error(
      `hino: ${shown} is not a storage key. A key is at most ${MAX_KEY} characters (a capital counts ` +
        'as two) of a-z, A-Z, 0-9, "-", "_" and ".", in segments joined by "/". A segment does not begin or end with a dot ' +
        'and is not a device name of Windows. Make the key in the application, such as ' +
        '"avatars/" and a randomUUID(), not from the name of a file.',
    )
  }
}

/**
 * The characters that turn the direction of a text or set a part of it apart, with which
 * `invoice\u202Efdp.exe` is shown as `invoiceexe.pdf`. Not the marks U+200E, U+200F and U+061C, nor
 * the joiners: names in Hebrew, Arabic and Persian have them, and they turn no letters.
 */
export const DIRECTION = /[\u202A-\u202E\u2066-\u2069]/g

/** Printable ASCII without a space at either end: a header value as it is. */
export const isContentType = (type: string) =>
  typeof type === 'string' && /^[!-~](?:[ -~]{0,253}[!-~])?$/.test(type)

export function checkContentType(type: string): void {
  if (!isContentType(type)) {
    throw new Error('hino: a content type is 1 to 255 printable ASCII characters')
  }
}

/** The expiry in milliseconds, cut to whole seconds. */
function expiryOf(value: number): number {
  if (!(Number.isFinite(value) && value >= 1000 && value <= MAX_EXPIRES)) {
    throw new Error(
      `hino: \`expiresIn\` is ${value}. It is in milliseconds, from 1000 to ${MAX_EXPIRES} (7 days).`,
    )
  }
  return Math.floor(value / 1000) * 1000
}

const noop = () => {}

/** What {@link partsOf} begins with. */
const FIRST_BUFFER = 64 * 1024

/**
 * The chunks of a body. A stream that is not read to its end, because storing failed, is
 * cancelled: a part of `uploadParts()` must be, or the parts behind it never arrive.
 */
export async function* chunksOf(
  body: ReadableStream<Uint8Array> | Uint8Array,
): AsyncGenerator<Uint8Array, void, undefined> {
  if (body instanceof Uint8Array) {
    yield body
    return
  }
  const reader = body.getReader()
  let done = false
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) {
        done = true
        return
      }
      if (!(next.value instanceof Uint8Array)) {
        throw new TypeError('hino: a stream that is stored gives `Uint8Array` chunks')
      }
      yield next.value
    }
  } finally {
    if (!done) await reader.cancel().catch(noop)
  }
}

/**
 * @internal The body in pieces of `size` bytes, and the last one, which is shorter or equal and empty only
 * for no bytes. There is one buffer: a piece is good until the next one is asked for.
 */
export async function* partsOf(body: ReadableStream<Uint8Array>, size: number) {
  // Only what was written into it is ever read. It grows: most files are far smaller than a piece.
  let buffer = Buffer.allocUnsafe(Math.min(size, FIRST_BUFFER))
  let length = 0
  for await (let chunk of chunksOf(body)) {
    while (chunk.length > 0) {
      if (length === size) {
        yield { bytes: buffer as Uint8Array, last: false }
        length = 0
      }
      const take = Math.min(size - length, chunk.length)
      if (length + take > buffer.length) {
        const larger = Buffer.allocUnsafe(Math.min(size, Math.max(length + take, buffer.length * 2)))
        larger.set(buffer.subarray(0, length))
        buffer = larger
      }
      buffer.set(chunk.subarray(0, take), length)
      length += take
      chunk = chunk.subarray(take)
    }
  }
  yield { bytes: buffer.subarray(0, length) as Uint8Array, last: true }
}

/**
 * Files by key. Inject it where files are kept: `private files = inject(Storage)`, with the
 * `storage()` plugin in the application.
 */
export class Storage {
  readonly #adapter: StorageAdapter

  constructor(adapter: StorageAdapter) {
    this.#adapter = adapter
  }

  /**
   * Stores a file, in the place of the one that has the key. A stream is read as it is stored,
   * not held in memory; when it fails, `put` fails with its error and nothing is stored.
   */
  async put(key: string, body: StorageBody, options: { contentType?: string } = {}): Promise<void> {
    const { contentType = 'application/octet-stream' } = options
    checkKey(key)
    checkContentType(contentType)
    const content = typeof body === 'string' ? new TextEncoder().encode(body) : body
    await this.#adapter.put(key, content, { contentType })
  }

  /** The file of a key, or `undefined` when there is none. */
  async get(key: string): Promise<StoredFile | undefined> {
    checkKey(key)
    return await this.#adapter.get(key)
  }

  /** Removes a file. It is no error that there is none. */
  async delete(key: string): Promise<void> {
    checkKey(key)
    await this.#adapter.delete(key)
  }

  /**
   * A URL with which the holder reads the file from the store, without the application, until it
   * expires. It is answered as a download (`Content-Disposition: attachment`).
   */
  async signDownload(key: string, options: SignDownloadOptions): Promise<string> {
    const { filename } = options
    checkKey(key)
    const expiresIn = expiryOf(options.expiresIn)
    if (!this.#adapter.signDownload) throw cannotSign()
    return await this.#adapter.signDownload(key, {
      expiresIn,
      ...(filename === undefined ? {} : { filename }),
    })
  }

  /**
   * A URL with which a browser stores a file of this size and type under the key, without the
   * application. It can be used again until it expires, and it replaces what has the key.
   */
  async signUpload(key: string, options: SignUploadOptions): Promise<SignedUpload> {
    const { contentType, size } = options
    checkKey(key)
    const expiresIn = expiryOf(options.expiresIn)
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_SIGNED_SIZE) {
      throw new Error(`hino: \`size\` is ${size}. It is a whole number from 1 to ${MAX_SIGNED_SIZE}.`)
    }
    checkContentType(contentType)
    if (!this.#adapter.signUpload) throw cannotSign()
    return await this.#adapter.signUpload(key, { expiresIn, contentType, size })
  }
}
providedBy(Storage, 'storage', 'hinojs/storage')

const cannotSign = () =>
  new Error(
    'hino: this storage adapter cannot sign URLs: memoryStorage() and diskStorage() have no store ' +
      'that a client could reach. Use s3Storage(), or send the file through a route of the app.',
  )

// What `Storage` promises over any adapter. Run for `memoryStorage` and `diskStorage` in
// test/storage/storage.test.ts and for `s3Storage` in test/s3/storage.test.ts.
import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { describe, expect, test } from 'vitest'
import { BodyLimit, Controller, createApp, Get, type Input, inject, Post } from '../../src/index.js'
import { Storage, type StorageAdapter, storage } from '../../src/storage/index.js'
import { uploadParts } from '../../src/upload/index.js'

const MiB = 1024 * 1024

/** Keys that could leave a folder, name a device, or be one file on one system and two on another. */
export const HOSTILE_KEYS = [
  '',
  '.',
  '..',
  '...',
  '../x',
  'a/../x',
  'a/..',
  './x',
  '/x',
  '/etc/passwd',
  'x/',
  'a//x',
  'C:',
  'C:/windows/win.ini',
  'c:x',
  '\\x',
  '..\\x',
  'a\\..\\..\\x',
  '\\\\server\\share\\x',
  '//server/share',
  '\\\\?\\c:\\x',
  'x\0',
  'x\0.png',
  'x\n',
  'x\r\ny',
  'con',
  'nul',
  'prn',
  'aux',
  'com1',
  'com0',
  'lpt9',
  'con.txt',
  'nul.tar.gz',
  'a/con',
  'con/a',
  'CON',
  'Nul.txt',
  'a/Com1',
  'conin$',
  'com¹',
  'file.txt:stream',
  'file::$DATA',
  'x.',
  'x ',
  ' x',
  'x. ',
  '.hidden',
  '.tmp-1',
  'a/.hidden',
  'a!b',
  '!a',
  'progra~1',
  'a+b',
  '%2e%2e/x',
  'a*b',
  'a?b',
  'a|b',
  'a<b',
  'a"b',
  'é',
  'ｘ',
  'a∕b',
  'x'.repeat(201),
  // A capital counts as two.
  'X'.repeat(101),
  `${'x'.repeat(199)}X`,
]

/** A stream of the given chunks, which then ends or fails. */
export function streamOf(chunks: Uint8Array[], fail?: Error) {
  let next = 0
  const cancelled: unknown[] = []
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (next < chunks.length) controller.enqueue(chunks[next++]!)
        else if (fail) controller.error(fail)
        else controller.close()
      },
      cancel: (reason) => void cancelled.push(reason ?? true),
    },
    { highWaterMark: 0 },
  )
  return { stream, cancelled }
}

/** `size` random bytes in chunks of uneven length, as they come from a connection. */
export function chunked(bytes: Uint8Array, length = 100_003) {
  const chunks: Uint8Array[] = []
  for (let at = 0; at < bytes.length; at += length) chunks.push(bytes.subarray(at, at + length))
  return chunks
}

export const read = async (stream: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(stream as RequestInit['body']).arrayBuffer())

export const textOf = async (files: Storage, key: string) => {
  const file = await files.get(key)
  return file && new TextDecoder().decode(await read(file.stream))
}

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export function storageContract(name: string, makeAdapter: () => StorageAdapter | Promise<StorageAdapter>) {
  const make = async () => new Storage(await makeAdapter())

  describe(`${name}: files`, () => {
    test('bytes are stored and come back with their size and type', async () => {
      const files = await make()
      await files.put('a/b.png', new Uint8Array([1, 2, 3]), { contentType: 'image/png' })
      const file = await files.get('a/b.png')
      expect(file).toMatchObject({ size: 3, contentType: 'image/png' })
      expect(await read(file!.stream)).toEqual(new Uint8Array([1, 2, 3]))
    })

    test('text is UTF-8, and a file without a type is bytes', async () => {
      const files = await make()
      await files.put('note', 'héllo €')
      const file = await files.get('note')
      expect(file).toMatchObject({ size: 10, contentType: 'application/octet-stream' })
      expect(new TextDecoder().decode(await read(file!.stream))).toBe('héllo €')
    })

    test('an empty file is a file', async () => {
      const files = await make()
      await files.put('empty/bytes', new Uint8Array())
      await files.put('empty/stream', streamOf([]).stream)
      for (const key of ['empty/bytes', 'empty/stream']) {
        const file = await files.get(key)
        expect(file?.size).toBe(0)
        expect(await read(file!.stream)).toHaveLength(0)
      }
    })

    test('a key without a file gives undefined, and can be deleted', async () => {
      const files = await make()
      expect(await files.get('nobody')).toBeUndefined()
      await files.delete('nobody')
      await files.put('somebody', 'x')
      await files.delete('somebody')
      expect(await files.get('somebody')).toBeUndefined()
    })

    test('a second put takes the place of the first, with its type', async () => {
      const files = await make()
      await files.put('k', 'first and longer', { contentType: 'text/plain' })
      await files.put('k', 'second', { contentType: 'text/css' })
      expect(await files.get('k')).toMatchObject({ size: 6, contentType: 'text/css' })
      expect(await textOf(files, 'k')).toBe('second')
    })

    test('a key and a key below it are two files', async () => {
      const files = await make()
      const keys = ['tree', 'tree/leaf', 'tree/leaf/more', 'tree-leaf', 'tree_leaf', 'tree.leaf']
      for (const key of keys) await files.put(key, key)
      for (const key of keys) expect(await textOf(files, key)).toBe(key)
    })

    test('a key of 200 characters and every allowed character', async () => {
      const files = await make()
      const keys = [
        'abcdefghijklmnopqrstuvwxyz/0123456789/-_/a.b-c_d',
        `${'k'.repeat(99)}/${'l'.repeat(100)}`,
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        'K'.repeat(100),
        `${'K'.repeat(50)}${'k'.repeat(100)}`,
      ]
      for (const key of keys) {
        await files.put(key, 'x')
        expect(await textOf(files, key)).toBe('x')
      }
    })

    test('keys that differ only in their capitals are two files', async () => {
      const files = await make()
      const keys = ['case/a', 'case/A', 'Case/a', 'CASE/A', 'case/aa', 'case/aA']
      for (const key of keys) await files.put(key, key)
      for (const key of keys) expect(await textOf(files, key)).toBe(key)
      await files.delete('case/a')
      expect(await files.get('case/a')).toBeUndefined()
      expect(await textOf(files, 'case/A')).toBe('case/A')
    })

    test('the id of a user of Better Auth is part of a key', async () => {
      const files = await make()
      const key = 'users/kJ8mQz2XbN4vLpRtY7wCfHs1GdAe9UoI/avatar.png'
      await files.put(key, 'picture')
      expect(await textOf(files, key)).toBe('picture')
    })

    test('what the caller does with its array changes nothing', async () => {
      const files = await make()
      const bytes = new Uint8Array([1, 2, 3])
      await files.put('k', bytes)
      bytes.fill(9)
      const first = await read((await files.get('k'))!.stream)
      expect(first).toEqual(new Uint8Array([1, 2, 3]))
      first.fill(7)
      expect(await read((await files.get('k'))!.stream)).toEqual(new Uint8Array([1, 2, 3]))
    })

    // Around the size of a part of S3, and several of them.
    test.each([8 * MiB - 1, 8 * MiB, 8 * MiB + 1, 16 * MiB, 20 * MiB + 17])(
      'a stream of %i bytes comes back as it was',
      async (size) => {
        const files = await make()
        const bytes = new Uint8Array(randomBytes(size))
        await files.put('big', streamOf(chunked(bytes)).stream)
        const file = await files.get('big')
        expect(file?.size).toBe(size)
        expect(hash(await read(file!.stream))).toBe(hash(bytes))
      },
      60_000,
    )

    test('one chunk larger than a part is divided', async () => {
      const files = await make()
      const bytes = new Uint8Array(randomBytes(17 * MiB))
      await files.put('big', streamOf([bytes]).stream)
      expect(hash(await read((await files.get('big'))!.stream))).toBe(hash(bytes))
    })
  })

  describe(`${name}: a put that fails`, () => {
    // Before anything was sent, and after parts of it were.
    test.each([1000, 18 * MiB])(
      'a source that fails after %i bytes stores nothing and keeps the old file',
      async (size) => {
        const files = await make()
        await files.put('kept', 'old', { contentType: 'text/plain' })
        const broken = new Error('the client went away')
        const chunks = chunked(new Uint8Array(size))
        await expect(files.put('kept', streamOf(chunks, broken).stream)).rejects.toBe(broken)
        await expect(files.put('new', streamOf(chunks, broken).stream)).rejects.toBe(broken)
        expect(await textOf(files, 'kept')).toBe('old')
        expect(await files.get('new')).toBeUndefined()
      },
    )

    test('a chunk that is not bytes is refused, and the rest of the stream is cancelled', async () => {
      const files = await make()
      const source = streamOf(['text' as unknown as Uint8Array, new Uint8Array(1)])
      await expect(files.put('text-chunk', source.stream)).rejects.toThrow('`Uint8Array` chunks')
      expect(source.cancelled).toHaveLength(1)
      expect(await files.get('text-chunk')).toBeUndefined()
    })
  })

  describe(`${name}: keys and options`, () => {
    test.each(HOSTILE_KEYS)('%j is not a key', async (key) => {
      const files = await make()
      await expect(files.put(key, 'x')).rejects.toThrow('is not a storage key')
      await expect(files.get(key)).rejects.toThrow('is not a storage key')
      await expect(files.delete(key)).rejects.toThrow('is not a storage key')
      await expect(files.signDownload(key, { expiresIn: 60_000 })).rejects.toThrow('is not a storage key')
      await expect(files.signUpload(key, { expiresIn: 60_000, size: 1, contentType: 'a/b' })).rejects.toThrow(
        'is not a storage key',
      )
    })

    test.each(['', 'a/b\r\nx-evil: 1', 'a/b\n', ' a/b', 'a/b ', 'é/b', 'a'.repeat(256)])(
      '%j is not a content type',
      async (contentType) => {
        const files = await make()
        await expect(files.put('typed', 'x', { contentType })).rejects.toThrow('content type')
        expect(await files.get('typed')).toBeUndefined()
      },
    )

    test('an expiry and a size are whole numbers in their range', async () => {
      const files = await make()
      const wrong = [0, -1, 1, 60, 999, Number.NaN, Number.POSITIVE_INFINITY, 604_800_001, undefined]
      for (const expiresIn of wrong) {
        await expect(files.signDownload('k', { expiresIn: expiresIn! })).rejects.toThrow('milliseconds')
        const options = { expiresIn: expiresIn!, contentType: 'a/b', size: 1 }
        await expect(files.signUpload('k', options)).rejects.toThrow('milliseconds')
      }
      for (const size of [0, -1, 1.5, 5 * 1024 ** 3 + 1, undefined]) {
        const options = { expiresIn: 60_000, contentType: 'a/b', size: size! }
        await expect(files.signUpload('k', options)).rejects.toThrow('`size`')
      }
    })
  })

  describe(`${name}: in an application`, () => {
    class Files {
      private files = inject(Storage)

      async put(c: Context) {
        for await (const part of uploadParts(c, { maxFileSize: 9 * MiB })) {
          if (part.kind === 'file') await this.files.put('upload', part.stream, part)
        }
        return { ok: true }
      }

      async get() {
        const file = await this.files.get('upload')
        return new Response(file?.stream as RequestInit['body'], {
          headers: { 'content-type': file!.contentType, 'content-length': String(file!.size) },
        })
      }
    }

    @Controller('/files')
    class FilesController {
      private files = inject(Files)

      @BodyLimit(30 * MiB)
      @Post()
      put(_input: Input, c: Context) {
        return this.files.put(c)
      }

      @Get('/')
      get() {
        return this.files.get()
      }
    }

    const form = (size: number) => {
      const body = new FormData()
      body.append('file', new File([new Uint8Array(size)], 'a.bin', { type: 'video/mp4' }))
      return { method: 'POST', body }
    }

    test('a part of an upload is streamed in, and one over its limit stores nothing', async () => {
      const app = await createApp({
        controllers: [FilesController],
        providers: [Files],
        plugins: [storage({ adapter: await makeAdapter() })],
      })
      await app.get(Storage).delete('upload')
      expect((await app.request('/files', form(10 * MiB))).status).toBe(413)
      expect(await app.get(Storage).get('upload')).toBeUndefined()

      expect((await app.request('/files', form(1000))).status).toBe(201)
      const back = await app.request('/files')
      expect(back.headers.get('content-type')).toBe('video/mp4')
      expect((await back.arrayBuffer()).byteLength).toBe(1000)
      await app.close()
    })
  })
}

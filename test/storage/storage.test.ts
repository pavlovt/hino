import { randomBytes } from 'node:crypto'
import { readdirSync, readlinkSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import type { Context } from 'hono'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { BodyLimit, Controller, createApp, type Input, inject, Post } from '../../src/index.js'
import { listen } from '../../src/node/index.js'
import { diskStorage, memoryStorage, Storage, storage } from '../../src/storage/index.js'
import { chunked, HOSTILE_KEYS, read, storageContract, streamOf, textOf } from './contract.js'

const linux = process.platform === 'linux'

/** How many files under `root` this process has open. Nothing is known of it but on Linux. */
function openFiles(root: string): number {
  if (!linux) return 0
  return readdirSync('/proc/self/fd').filter((fd) => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`).startsWith(root)
    } catch {
      return false
    }
  }).length
}

const made: string[] = []
async function folder() {
  const path = await mkdtemp(join(tmpdir(), 'hino-storage-'))
  made.push(path)
  return path
}
afterAll(async () => {
  for (const path of made) await rm(path, { recursive: true, force: true })
})

storageContract('memoryStorage', memoryStorage)
storageContract('diskStorage', async () => diskStorage(join(await folder(), 'root')))

describe('adapters without a store to sign for', () => {
  test.each(['memory', 'disk'])('%s refuses to sign', async (kind) => {
    const files = new Storage(kind === 'memory' ? memoryStorage() : diskStorage(await folder()))
    await expect(files.signDownload('k', { expiresIn: 60_000 })).rejects.toThrow('cannot sign URLs')
    await expect(files.signUpload('k', { expiresIn: 60_000, size: 1, contentType: 'a/b' })).rejects.toThrow(
      'cannot sign URLs',
    )
  })
})

describe('diskStorage', () => {
  test('a folder must be named', () => {
    expect(() => diskStorage('')).toThrow('name the folder')
  })

  test('the folder is flat, and nothing but the files is in it', async () => {
    const root = join(await folder(), 'not/there/yet')
    const files = new Storage(diskStorage(root))
    expect(await files.get('a/b/c')).toBeUndefined()
    await files.delete('a/b/c')
    await files.put('a/b/c', 'text', { contentType: 'text/plain' })
    expect(await readdir(root)).toEqual(['a+b+c'])
    expect(await readFile(join(root, 'a+b+c'), 'utf8')).toBe('hino1 text/plain\ntext')
  })

  // The adapter itself checks too, for a caller that goes past `Storage`.
  test.each(HOSTILE_KEYS)('%j does not leave the folder', async (key) => {
    const outer = await folder()
    await writeFile(join(outer, 'x'), 'outside')
    const root = join(outer, 'root')
    await mkdir(root)
    const adapter = diskStorage(root)
    await expect(adapter.put(key, new Uint8Array([1]), { contentType: 'a/b' })).rejects.toThrow('storage key')
    await expect(adapter.get(key)).rejects.toThrow('storage key')
    await expect(adapter.delete(key)).rejects.toThrow('storage key')
    expect(await readdir(root)).toEqual([])
    expect((await readdir(outer)).sort()).toEqual(['root', 'x'])
    expect(await readFile(join(outer, 'x'), 'utf8')).toBe('outside')
  })

  test('a content type that would end the first line is refused, also past `Storage`', async () => {
    const root = await folder()
    const adapter = diskStorage(root)
    await expect(adapter.put('k', new Uint8Array([1]), { contentType: 'a/b\nmore' })).rejects.toThrow(
      'content type',
    )
    expect(await readdir(root)).toEqual([])
  })

  test('a file whose place a link has taken since fails the stream, and the link is not followed', async (context) => {
    const outer = await folder()
    await writeFile(join(outer, 'secret'), 'hino1 text/plain\nsecret')
    const root = join(outer, 'root')
    const files = new Storage(diskStorage(root))
    await files.put('k', 'public', { contentType: 'text/plain' })
    const file = (await files.get('k'))!
    await files.delete('k')
    try {
      await symlink(join(outer, 'secret'), join(root, 'k'), 'file')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return context.skip()
      throw error
    }
    await expect(read(file.stream)).rejects.toThrow('was replaced or deleted before it was read')
  })

  test('a failed put leaves no temporary file', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    await files.put('kept', 'old')
    const broken = streamOf(chunked(new Uint8Array(3_000_000)), new Error('broken'))
    await expect(files.put('kept', broken.stream)).rejects.toThrow('broken')
    expect(await readdir(root)).toEqual(['kept'])
  })

  // Windows under load has held up a single rename for 16 seconds, and this one tries many.
  test('a put that cannot be moved to its place leaves no temporary file', { timeout: 90_000 }, async () => {
    const root = await folder()
    await mkdir(join(root, 'taken'))
    await writeFile(join(root, 'taken', 'inside'), 'x')
    const files = new Storage(diskStorage(root))
    await expect(files.put('taken', 'x')).rejects.toThrow()
    expect(await readdir(root)).toEqual(['taken'])
    expect(await files.get('taken')).toBeUndefined()
  })

  test('a folder that cannot be made fails the put', async () => {
    const root = join(await folder(), 'file')
    await writeFile(root, 'x')
    await expect(new Storage(diskStorage(root)).put('k', 'x')).rejects.toThrow()
  })

  test('a link in the folder is not followed, and put and delete change only the link', async (context) => {
    const outer = await folder()
    const secret = join(outer, 'secret')
    await writeFile(secret, 'hino1 text/plain\nsecret')
    const root = join(outer, 'root')
    await mkdir(root)
    try {
      await symlink(secret, join(root, 'link'), 'file')
      await symlink(secret, join(root, 'gone'), 'file')
    } catch (error) {
      // Windows lets only some accounts make links to files.
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return context.skip()
      throw error
    }
    const files = new Storage(diskStorage(root))
    expect(await files.get('link')).toBeUndefined()
    await files.put('link', 'mine')
    await files.delete('gone')
    expect(await textOf(files, 'link')).toBe('mine')
    expect(await readFile(secret, 'utf8')).toBe('hino1 text/plain\nsecret')
    expect(await readdir(root)).toEqual(['link'])
  })

  // A junction is the link to a folder that every account of Windows may make.
  test('a link to a folder in the place of a file is not followed', async () => {
    const outer = await folder()
    await mkdir(join(outer, 'elsewhere'))
    await writeFile(join(outer, 'elsewhere', 'x'), 'outside')
    const root = join(outer, 'root')
    await mkdir(root)
    await symlink(join(outer, 'elsewhere'), join(root, 'a'), 'junction')
    const files = new Storage(diskStorage(root))
    expect(await files.get('a')).toBeUndefined()
    // "a/x" is the file "a+x" beside the link, not "x" behind it.
    expect(await files.get('a/x')).toBeUndefined()
    await files.put('a/x', 'mine')
    expect(await readFile(join(outer, 'elsewhere', 'x'), 'utf8')).toBe('outside')
  })

  test.each([
    ['no newline', 'no first line'],
    ['a newline early', 'title\nthe rest'],
    ['a type and no marker', 'text/plain\nthe rest'],
    ['the marker of another version', 'hino2 text/plain\nthe rest'],
    ['a marker and no type', 'hino1 \nthe rest'],
    ['a marker and no header value', 'hino1 é\nthe rest'],
  ])('a file with %s is an error, not a file', async (_name, content) => {
    const root = await folder()
    await writeFile(join(root, 'stray'), content)
    await expect(new Storage(diskStorage(root)).get('stray')).rejects.toThrow('not written by this version')
  })

  test('the longest content type is read back', async () => {
    const files = new Storage(diskStorage(await folder()))
    const contentType = `a/${'b'.repeat(253)}`
    await files.put('k', 'x', { contentType })
    expect((await files.get('k'))?.contentType).toBe(contentType)
  })

  test('only a capital changes the name of a file, to "!" and the small letter', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    await files.put('users/aB9/Photo.PNG', 'x')
    await files.put('users/ab9/photo.png', 'x')
    expect((await readdir(root)).sort()).toEqual(['users+a!b9+!photo.!p!n!g', 'users+ab9+photo.png'])
  })

  test('a file replaced or removed before its first read fails, and gives nothing else', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    await files.put('k', 'first')
    const replaced = (await files.get('k'))!
    await files.put('k', 'second, and longer')
    await expect(read(replaced.stream)).rejects.toThrow('replaced or deleted')
    const removed = (await files.get('k'))!
    await files.delete('k')
    await expect(read(removed.stream)).rejects.toThrow('replaced or deleted')
  })

  test('a file that is being read can be replaced and removed, and nothing is mixed', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    const bytes = new Uint8Array(randomBytes(1_000_000))
    await files.put('k', bytes)
    const reader = (await files.get('k'))!.stream.getReader()
    const chunks = [(await reader.read()).value!]
    await files.put('k', 'new')
    expect(await textOf(files, 'k')).toBe('new')
    await files.delete('k')
    await files.put('k', 'again')
    const rest = async () => {
      for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value)
    }
    if (process.platform === 'win32') {
      // The file is not held open there, so the reader is told that its file is gone.
      await expect(rest()).rejects.toThrow('replaced or deleted')
    } else {
      await rest()
      expect(Buffer.concat(chunks).equals(bytes)).toBe(true)
    }
  })

  test('a file that was cut short under the reader is an error', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    await files.put('k', new Uint8Array(1_000_000))
    const reader = (await files.get('k'))!.stream.getReader()
    await reader.read()
    await writeFile(join(root, 'k'), 'x')
    await expect(async () => {
      while (!(await reader.read()).done);
    }).rejects.toThrow(/cut short|replaced or deleted/)
  })

  test('a stream that is cancelled, before and during a read, closes its file', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    await files.put('k', new Uint8Array(1_000_000))
    await (await files.get('k'))!.stream.cancel()
    const reader = (await files.get('k'))!.stream.getReader()
    const reading = reader.read()
    await reader.cancel()
    await reading
    const started = (await files.get('k'))!.stream.getReader()
    await started.read()
    expect(openFiles(root)).toBe(linux ? 1 : 0)
    await started.cancel()
    expect(openFiles(root)).toBe(0)
    await files.delete('k')
    expect(await readdir(root)).toEqual([])
  })

  // What a process holds open is listed on Linux only.
  test.skipIf(!linux)(
    'a stream that nobody reads opens no file, and one that is read holds none after',
    async () => {
      const root = await folder()
      const files = new Storage(diskStorage(root))
      await files.put('k', new Uint8Array(1_000_000))
      const streams = await Promise.all(
        Array.from({ length: 20 }, async () => (await files.get('k'))!.stream),
      )
      expect(openFiles(root)).toBe(0)
      for (const stream of streams) await read(stream)
      expect(openFiles(root)).toBe(0)
    },
  )

  test.skipIf(!linux)(
    'a stream that is read in part and dropped is closed when it is collected',
    async () => {
      const root = await folder()
      const files = new Storage(diskStorage(root))
      await files.put('k', new Uint8Array(1_000_000))
      // Held until they are counted: the collector may come at any time.
      const readers: ReadableStreamDefaultReader<Uint8Array>[] = []
      const open = async () => {
        const reader = (await files.get('k'))!.stream.getReader()
        await reader.read()
        readers.push(reader)
      }
      for (let i = 0; i < 20; i++) await open()
      expect(openFiles(root)).toBe(20)
      readers.length = 0
      setFlagsFromString('--expose-gc')
      const collect = runInNewContext('gc') as () => void
      await vi.waitFor(() => {
        collect()
        expect(openFiles(root)).toBe(0)
      })
    },
  )

  test('many calls on one key at once give whole files or none', async () => {
    const root = await folder()
    const files = new Storage(diskStorage(root))
    const contents = ['a'.repeat(100_000), 'b'.repeat(200_000)]
    const reads: Promise<unknown>[] = []
    await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        if (i % 3 === 0) await files.put('k', contents[i % 2]!)
        else if (i % 7 === 0) await files.delete('k')
        else {
          const file = await files.get('k')
          if (file) {
            reads.push(
              read(file.stream).then(
                (bytes) => expect(contents).toContain(new TextDecoder().decode(bytes)),
                (error) => expect(error.message).toContain('replaced or deleted'),
              ),
            )
          }
        }
      }),
    )
    await Promise.all(reads)
    expect((await readdir(root)).filter((name) => name !== 'k')).toEqual([])
  })

  test('a client that goes away in the middle of a raw body stores nothing', async () => {
    const root = await folder()
    let done!: (outcome: unknown) => void
    const outcome = new Promise((resolve) => {
      done = resolve
    })

    @Controller('/raw')
    class RawController {
      private files = inject(Storage)

      @BodyLimit(false)
      @Post()
      async put(_input: Input, c: Context) {
        try {
          await this.files.put('raw', c.req.raw.body!)
          done('stored')
        } catch (error) {
          done(error)
        }
        return { ok: true }
      }
    }

    const app = await createApp({
      controllers: [RawController],
      plugins: [storage({ adapter: diskStorage(root) })],
      logger: false,
    })
    const { port, close } = await listen(app, { port: 0, signals: false })
    const client = request({ port, method: 'POST', path: '/raw', headers: { 'content-length': '1000000' } })
    client.on('error', () => {})
    client.write(new Uint8Array(100_000))
    setTimeout(() => client.destroy(), 200)
    expect(await outcome).toBeInstanceOf(Error)
    expect(await readdir(root)).toEqual([])
    await close()
  })
})

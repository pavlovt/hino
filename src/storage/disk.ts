// Files in one folder of the local disk. The folder is flat: the "/" of a key is a "+" in the name
// of its file, so there are no folders to make, to clean up or to be led out of by a link. A capital
// is "!" and the small letter, so that two keys are two files on a disk that takes `A` for `a`.
// A file begins with a line, `hino1 image/png`, that holds its content type, so that one rename
// stores both.
import { randomUUID } from 'node:crypto'
import { close, constants, fstat, open as openNumber, read } from 'node:fs'
import { type FileHandle, lstat, mkdir, open, rename, rm, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { checkContentType, checkKey, chunksOf, isContentType, type StorageAdapter } from './storage.js'

/** What the first line begins with. Another format gets another number. */
const MARKER = 'hino1 '
/** The longest first line: the marker, a content type of 255 characters and the end. */
const HEADER = MARKER.length + 256
const CHUNK = 256 * 1024
// Not on Windows, where `lstat` alone keeps a link out.
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)

const noop = () => {}
// Descriptors as numbers for the streams: a `FileHandle` that is left to the garbage collector,
// as with a stream that nobody reads to its end, stops the process in Node 26.
const file = {
  open: promisify(openNumber),
  stat: promisify(fstat),
  read: promisify(read),
  close: promisify(close),
}
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

/**
 * Windows refuses for a moment to replace, open or remove a file that another call is replacing
 * or removing. Elsewhere these errors are what they say.
 */
async function patiently<T>(action: () => Promise<T>): Promise<T> {
  const until = Date.now() + 1000
  // Counted too: under load Windows has held up a single call for 16 seconds.
  const least = 20
  for (let attempt = 1; ; attempt++) {
    try {
      return await action()
    } catch (error) {
      const busy = ['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error)!)
      if (process.platform !== 'win32' || !busy || (attempt >= least && Date.now() > until)) throw error
      await new Promise((done) => setTimeout(done, Math.min(attempt * 2, 50)))
    }
  }
}

/** `undefined` for a file that is not there, or that a link took the place of. */
async function found<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await patiently(action)
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ELOOP') return undefined
    throw error
  }
}

// A stream that is read in part and dropped, never to be cancelled, is closed when it is collected.
const dropped = new FinalizationRegistry<{ fd?: number | undefined }>(({ fd }) => {
  if (fd !== undefined) close(fd, noop)
})

/** So that the new name is on the disk too. Windows cannot, and the file is stored either way. */
async function syncFolder(folder: string): Promise<void> {
  if (process.platform === 'win32') return
  let handle: FileHandle | undefined
  try {
    handle = await open(folder, 'r')
    await handle.sync()
  } catch {
    // Some file systems do not sync a folder.
  } finally {
    await handle?.close().catch(noop)
  }
}

/** What tells a file from one that took its place. */
const identity = async (fd: number) => {
  const { dev, ino, size, mtimeNs } = await file.stat(fd, { bigint: true })
  return { id: `${dev}:${ino}:${size}:${mtimeNs}`, size: Number(size) }
}

/**
 * Keeps files in `root`, which is made when the first one is stored. The folder belongs to the
 * adapter: its files are not plain copies, and nothing else should write there. A file is written
 * beside its place and renamed into it, so there is never half a file. It cannot sign URLs.
 */
export function diskStorage(root: string): StorageAdapter {
  if (!root) throw new Error('hino: diskStorage(): name the folder that the files are kept in')
  const folder = resolve(root)
  const pathOf = (key: string) => {
    checkKey(key)
    const name = key.replace(/[A-Z]/g, (capital) => `!${capital.toLowerCase()}`).replaceAll('/', '+')
    return join(folder, name)
  }

  return {
    async put(key, body, { contentType }) {
      const path = pathOf(key)
      checkContentType(contentType)
      await mkdir(folder, { recursive: true })
      // No key begins with a dot, so this is no file of one.
      const temporary = join(folder, `.tmp-${randomUUID()}`)
      let handle: FileHandle | undefined
      try {
        handle = await open(temporary, 'wx')
        await handle.writeFile(`${MARKER}${contentType}\n`)
        for await (const chunk of chunksOf(body)) await handle.writeFile(chunk)
        await handle.sync()
        await handle.close()
        await patiently(() => rename(temporary, path))
      } catch (error) {
        await handle?.close().catch(noop)
        // That it cannot be removed must not take the place of why the file was not stored.
        await rm(temporary, { force: true }).catch(noop)
        throw error
      }
      await syncFolder(folder)
    },

    async get(key) {
      const path = pathOf(key)
      const entry = await found(() => lstat(path))
      // A link or a folder is not something that this adapter made: it is not followed.
      if (!entry?.isFile()) return undefined
      const fd = await found(() => file.open(path, READ))
      if (fd === undefined) return undefined
      let header: Buffer
      let stored: Awaited<ReturnType<typeof identity>>
      try {
        stored = await identity(fd)
        const { bytesRead, buffer } = await file.read(fd, Buffer.alloc(HEADER), 0, HEADER, 0)
        header = buffer.subarray(0, bytesRead)
      } finally {
        await file.close(fd)
      }
      const end = header.indexOf('\n')
      const line = header.toString('latin1', 0, Math.max(end, 0))
      const contentType = line.slice(MARKER.length)
      if (!line.startsWith(MARKER) || !isContentType(contentType)) {
        throw new Error(
          `hino: diskStorage(): the file of "${key}" does not begin with a line "${MARKER}<content type>": ` +
            'it was not written by this version of diskStorage()',
        )
      }
      return {
        stream: contentOf(path, key, stored.id, end + 1, stored.size),
        size: stored.size - end - 1,
        contentType,
      }
    },

    async delete(key) {
      await found(() => unlink(pathOf(key)))
    },
  }
}

/**
 * The content, from `position` to `end`. The file is opened at the first read and not before: a
 * stream that nobody reads, as for a `HEAD` request, then holds nothing open. Once open, it gives
 * the file it began with, whatever takes its place. Not on Windows, which refuses to replace a
 * file that is open: there it is opened for each chunk, and a file that was replaced in between
 * fails the stream.
 */
function contentOf(path: string, key: string, id: string, position: number, end: number) {
  // Apart from the closures, so that the registry can hold it without holding the stream.
  const held: { fd?: number | undefined } = {}
  let cancelled = false
  let reading = Promise.resolve()
  const release = async () => {
    const { fd } = held
    held.fd = undefined
    if (fd !== undefined) await file.close(fd)
  }
  const begin = async () => {
    const fd = await found(() => file.open(path, READ))
    if (fd !== undefined && (await identity(fd)).id === id) return fd
    if (fd !== undefined) await file.close(fd)
    throw new Error(`hino: diskStorage(): the file of "${key}" was replaced or deleted before it was read`)
  }
  const next = async (controller: ReadableStreamDefaultController<Uint8Array>) => {
    try {
      held.fd ??= await begin()
      let chunk: Uint8Array | undefined
      if (position < end) {
        const length = Math.min(CHUNK, end - position)
        const { bytesRead, buffer } = await file.read(held.fd, new Uint8Array(length), 0, length, position)
        if (bytesRead === 0) throw new Error(`hino: diskStorage(): the file of "${key}" was cut short`)
        position += bytesRead
        chunk = buffer.subarray(0, bytesRead)
      }
      const over = position >= end
      // Before the chunk is given, so that whoever has it can replace the file.
      if (over || cancelled || process.platform === 'win32') await release()
      if (cancelled) return
      if (chunk) controller.enqueue(chunk)
      if (over) controller.close()
    } catch (error) {
      await release()
      throw error
    }
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => (reading = next(controller)),
      // After the read that is under way, so that no number is closed while it is used.
      async cancel() {
        cancelled = true
        await reading.catch(noop)
        await release()
      },
    },
    { highWaterMark: 0 },
  )
  dropped.register(stream, held)
  return stream
}

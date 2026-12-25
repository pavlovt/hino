// What `diskStorage` does when the disk itself fails, or cannot be seen to: with `node:fs` watched.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { diskStorage, Storage } from '../../src/storage/index.js'

const synced: string[] = []
let failRemove = false

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args)
      const sync = handle.sync.bind(handle)
      handle.sync = async () => {
        synced.push(String(args[0]))
        await sync()
      }
      return handle
    },
    rm: async (...args: Parameters<typeof real.rm>) => {
      if (failRemove && String(args[0]).includes('.tmp-')) throw new Error('cannot remove')
      await real.rm(...args)
    },
  }
})

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'hino-storage-'))
  synced.length = 0
  failRemove = false
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('diskStorage when the disk fails', () => {
  test('that the temporary file cannot be removed does not hide why nothing was stored', async () => {
    failRemove = true
    const source = new ReadableStream<Uint8Array>({ start: (c) => c.error(new Error('the source failed')) })
    await expect(new Storage(diskStorage(root)).put('k', source)).rejects.toThrow('the source failed')
  })

  // Windows cannot open a folder to sync it.
  test.skipIf(process.platform === 'win32')('the folder is synced after the file has its name', async () => {
    await new Storage(diskStorage(root)).put('k', 'x')
    expect(synced).toHaveLength(2)
    expect(synced[1]).toBe(root)
  })
})

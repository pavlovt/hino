import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { diskStorage } from '../../src/storage/disk.js'
import { Storage } from '../../src/storage/index.js'

const refused = vi.hoisted(() => ({ times: 0, each: () => {} }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    rename: async (from: string, to: string) => {
      if (refused.times-- <= 0) return real.rename(from, to)
      refused.each()
      throw Object.assign(new Error('busy'), { code: 'EPERM' })
    },
  }
})

const { platform } = process
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.restoreAllMocks()
})

test('a rename that Windows holds up for longer than the patience is still tried again', async () => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
  const root = await mkdtemp(join(tmpdir(), 'hino-busy-'))
  try {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    refused.times = 3
    refused.each = () => {
      now += 5_000
    }
    const files = new Storage(diskStorage(root))
    await files.put('k', 'text')
    expect(await new Response((await files.get('k'))!.stream).text()).toBe('text')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

import { expect, test } from 'vitest'
import { createClient } from '../src/client/index.js'
import { createClientManifest } from '../src/client/manifest.js'
import { Controller, createApp, Get } from '../src/index.js'

@Controller()
class Odd {
  @Get('items:batchGet')
  batch() {
    return 'batch'
  }

  @Get('files/a-:id/:name')
  file() {
    return 'file'
  }

  @Get('text')
  toString() {
    return 'text'
  }
}

test('a `:` inside a segment is a letter of the path, and a handler may be named as what objects have', async () => {
  const app = await createApp({ controllers: [Odd], logger: false })
  const manifest = createClientManifest(app, { odd: Odd })
  expect(Object.keys(manifest.odd!).sort()).toEqual(['batch', 'file', 'toString'])
  const urls: string[] = []
  const client = createClient<{ odd: typeof Odd }>(manifest, {
    baseUrl: 'http://localhost',
    fetch: async (url, init) => {
      urls.push(String(url))
      return app.request(url, init)
    },
  })
  const odd = client.odd as unknown as Record<string, (input?: object) => Promise<unknown>>
  expect(await odd.batch!()).toBe('batch')
  expect(await odd.file!({ params: { name: 'n' } })).toBe('file')
  expect(await odd.toString!()).toBe('text')
  expect(urls).toEqual([
    'http://localhost/items:batchGet',
    'http://localhost/files/a-:id/n',
    'http://localhost/text',
  ])
  await app.close()
})

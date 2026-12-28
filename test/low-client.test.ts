import type { Context } from 'hono'
import { expect, test } from 'vitest'
import { createClient } from '../src/client/index.js'
import { createClientManifest } from '../src/client/manifest.js'
import { Controller, createApp, Get } from '../src/index.js'

@Controller('x/:id')
class Inside {
  @Get('v:version')
  version(_input: unknown, c: Context) {
    return `${c.req.param('id')} ${c.req.param('version')}`
  }
}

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

test('a `:` inside a segment may be a parameter or a letter, and a handler may be named as what objects have', async () => {
  const app = await createApp({ controllers: [Odd, Inside], logger: false })
  const manifest = createClientManifest(app, { odd: Odd, inside: Inside })
  expect(Object.keys(manifest.odd!).sort()).toEqual(['batch', 'file', 'toString'])
  const urls: string[] = []
  const client = createClient<{ odd: typeof Odd; inside: typeof Inside }>(manifest, {
    baseUrl: 'http://localhost',
    fetch: async (url, init) => {
      urls.push(String(url))
      return app.request(url, init)
    },
  })
  const odd = client.odd as unknown as Record<string, (input?: object) => Promise<unknown>>
  expect(await odd.batch!()).toBe('batch')
  expect(await odd.file!({ params: { id: '7', name: 'n' } })).toBe('file')
  expect(await odd.toString!()).toBe('text')
  expect(urls).toEqual([
    'http://localhost/items:batchGet',
    'http://localhost/files/a-7/n',
    'http://localhost/text',
  ])
  expect(await client.inside.version({ params: { id: '1', version: '7' } })).toBe('1 7')
  expect(urls.at(-1)).toBe('http://localhost/x/1/v7')
  await app.close()
})

import { strict as assert } from 'node:assert'
import { type App, hidden } from '../../src/hidden.js'

const MiB = 1024 * 1024
const png = (size: number) =>
  Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(size - 8, 7)])
const jpeg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.from('a picture')])

async function upload(app: App, bytes?: Buffer, type = 'image/png', name: string | null = 'ana') {
  const form = new FormData()
  if (name !== null) form.set('name', name)
  if (bytes) form.set('picture', new File([new Uint8Array(bytes)], 'me.png', { type }))
  const response = await app.fetch('/avatars', { method: 'POST', body: form })
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : undefined }
}

export default hidden({
  level: 'medium',
  feature: 'an upload',
  pages: ['uploads'],
  tests: {
    'keeps a picture and gives it back': async (start) => {
      const app = await start()
      const small = await upload(app, png(500))
      assert.equal(small.status, 201)
      assert.partialDeepStrictEqual(small.body, { name: 'ana', type: 'image/png', size: 500 })
      const response = await app.fetch(`/avatars/${small.body.id}`)
      assert.equal(response.headers.get('content-type'), 'image/png')
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(png(500)))
      assert.equal((await upload(app, jpeg, 'image/jpeg')).body.type, 'image/jpeg')
      assert.equal((await app.get('/avatars/none')).status, 404)
    },
    // The mistake: the framework's own limit for a body is smaller than the file may be.
    'takes 2 MiB and not a byte more': async (start) => {
      const app = await start()
      const largest = await upload(app, png(2 * MiB))
      assert.equal(largest.status, 201)
      assert.equal(largest.body.size, 2 * MiB)
      assert.ok([400, 413].includes((await upload(app, png(2 * MiB + 1))).status))
      assert.ok([400, 413].includes((await upload(app, png(8 * MiB))).status))
    },
    'a form that lacks something is refused': async (start) => {
      const app = await start()
      assert.equal((await upload(app, undefined)).status, 400)
      assert.equal((await upload(app, png(100), 'image/png', null)).status, 400)
      assert.equal((await upload(app, png(100), 'image/png', '')).status, 400)
      assert.equal((await upload(app, Buffer.from('%PDF-1.7 x'), 'application/pdf')).status, 400)
    },
    // The mistake: the type that the browser claims is believed.
    'the content decides, not the name': async (start) => {
      const app = await start()
      const page = Buffer.from('<script>alert(document.cookie)</script>')
      assert.equal((await upload(app, page, 'image/png')).status, 400)
      const claimed = await upload(app, jpeg, 'image/png')
      assert.equal(claimed.status, 201)
      assert.equal(claimed.body.type, 'image/jpeg')
      const response = await app.fetch(`/avatars/${claimed.body.id}`)
      assert.equal(response.headers.get('content-type'), 'image/jpeg')
    },
  },
})

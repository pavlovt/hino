import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signedInAs } from 'hinojs/auth'
import { createTestApp } from 'hinojs/testing'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { options } from './app.js'

// The tests are signed in as one user, unless they say otherwise.
const ada = signedInAs('ada')

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'hino-uploads-'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3])

const form = (fields: Record<string, string | File>) => {
  const body = new FormData()
  for (const [name, value] of Object.entries(fields)) body.append(name, value)
  return { method: 'POST', body }
}

test('a picture is kept, and comes back as a download with the type of its content', async () => {
  const app = await createTestApp({ ...options(folder), overrides: [ada] })
  const picture = new File([png], '../it’s me.png', { type: 'image/png' })
  const created = await app.request('/pictures', form({ title: 'Me', picture }))
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  // On disk it has the name that the app made.
  expect(await readdir(folder)).toEqual([id])

  const file = await app.request(`/files/${id}`)
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(png)
  expect(file.headers.get('content-type')).toBe('image/png')
  expect(file.headers.get('x-content-type-options')).toBe('nosniff')
  expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''/)
})

test('a file that only says it is a picture is refused, and nothing of it stays', async () => {
  const app = await createTestApp({ ...options(folder), overrides: [ada] })
  const page = '<script>alert(1)</script>'
  const honest = new File([page], 'page.html', { type: 'text/html' })
  const refused = await app.request('/pictures', form({ title: 'Me', picture: honest }))
  expect(await refused.json()).toMatchObject({ status: 400, errors: [{ in: 'body', path: 'picture' }] })

  const lying = new File([page], 'me.png', { type: 'image/png' })
  expect((await app.request('/pictures', form({ title: 'Me', picture: lying }))).status).toBe(400)
  expect(await readdir(folder)).toEqual([])
})

test('a video is streamed to disk, and a cut connection leaves nothing', async () => {
  const app = await createTestApp({ ...options(folder), overrides: [ada] })
  const video = new File([mp4, new Uint8Array(3 * 1024 * 1024)], 'film.mp4', { type: 'video/mp4' })
  const created = await app.request('/videos', form({ video }))
  expect(await created.json()).toMatchObject({ name: 'film.mp4', type: 'video/mp4' })
  expect((await readdir(folder)).length).toBe(1)

  const whole = new Request('http://localhost/videos', form({ video }))
  const start = (await whole.clone().arrayBuffer()).slice(0, 1_000_000)
  const cut = await app.request('/videos', { method: 'POST', headers: whole.headers, body: start })
  expect(cut.status).toBe(400)
  expect((await readdir(folder)).length).toBe(1)
})

test('a file of somebody else is not found', async () => {
  const app = await createTestApp(options(folder))
  const picture = new File([png], 'me.png', { type: 'image/png' })
  const as = (name: string) => ({ authorization: `Bearer token-of-${name}` })
  const created = await app.request('/pictures', { ...form({ title: 'Me', picture }), headers: as('ada') })
  const { id } = (await created.json()) as { id: string }

  expect((await app.request(`/files/${id}`, { headers: as('bob') })).status).toBe(404)
  expect((await app.request(`/files/${id}`, { headers: as('ada') })).status).toBe(200)
})

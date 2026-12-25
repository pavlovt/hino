import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestApp } from 'hinojs/testing'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { options } from './app.js'

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'hino-storage-'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

const form = (file: File) => {
  const body = new FormData()
  body.append('file', file)
  return { method: 'POST', body }
}

test('a document is stored, comes back as a download and can be removed', async () => {
  const app = await createTestApp(options(folder))
  const page = new File(['<script>alert(1)</script>'], '../../it’s.html', { type: 'text/html' })
  const created = await app.request('/documents', form(page))
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  // The key is the application's, whatever the file was called.
  expect(await readdir(folder)).toEqual([`documents+${id}`])

  const got = await app.request(`/documents/${id}`)
  expect(await got.text()).toBe('<script>alert(1)</script>')
  expect(got.headers.get('content-type')).toBe('text/html')
  expect(got.headers.get('content-length')).toBe('25')
  expect(got.headers.get('x-content-type-options')).toBe('nosniff')
  expect(got.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''it%E2%80%99s/)

  expect((await app.request(`/documents/${id}`, { method: 'DELETE' })).status).toBe(204)
  expect((await app.request(`/documents/${id}`)).status).toBe(404)
  expect(await readdir(folder)).toEqual([])
})

test('a type that is no content type is kept as bytes, not answered with a 500', async () => {
  const app = await createTestApp(options(folder))
  const body = [
    '--B',
    'content-disposition: form-data; name="file"; filename="a"',
    'content-type: é/x',
    '',
    'x',
    '--B--',
    '',
  ].join('\r\n')
  const headers = { 'content-type': 'multipart/form-data; boundary=B' }
  const created = await app.request('/documents', { method: 'POST', headers, body })
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  const got = await app.request(`/documents/${id}`)
  expect(got.headers.get('content-type')).toBe('application/octet-stream')
  await got.body?.cancel()
})

test('a form without the file is refused', async () => {
  const app = await createTestApp(options(folder))
  const body = new FormData()
  body.append('other', 'x')
  expect((await app.request('/documents', { method: 'POST', body })).status).toBe(400)
})

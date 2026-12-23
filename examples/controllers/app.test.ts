import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

const json = (body: unknown) => ({
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

test('routes answer with the status and body their handler implies', async () => {
  const app = await createTestApp(options)

  const list = await app.request('/notes')
  expect(list.status).toBe(200)
  expect(await list.json()).toEqual([{ id: 1, text: 'Read the guide' }])

  const created = await app.request('/notes', { method: 'POST', ...json({ text: 'Write a test' }) })
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 2, text: 'Write a test' })

  const replaced = await app.request('/notes/2', { method: 'PUT', ...json({ text: 'Done' }) })
  expect(replaced.status).toBe(202)

  expect((await app.request('/notes/2', { method: 'DELETE' })).status).toBe(204)

  const missing = await app.request('/notes/2')
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ title: 'Not Found', detail: 'No note with id 2' })
})

test('text, headers, redirects and a Response built by hand', async () => {
  const app = await createTestApp(options)

  const exported = await app.request('/notes/export')
  expect(exported.headers.get('content-type')).toContain('text/plain')
  expect(exported.headers.get('content-disposition')).toBe('attachment; filename="notes.txt"')
  expect(await exported.text()).toBe('Read the guide')

  const redirect = await app.request('/notes/first')
  expect(redirect.status).toBe(302)
  expect(redirect.headers.get('location')).toBe('/notes/1')

  const count = await app.request('/notes/count')
  expect(count.headers.get('cache-control')).toBe('max-age=60')
  expect(await count.json()).toEqual({ count: 1 })
})

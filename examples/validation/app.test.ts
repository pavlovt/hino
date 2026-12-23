import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'

const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

test('a valid request is coerced, defaulted, and its response is filtered', async () => {
  const app = await createTestApp(options)

  const created = await app.request('/tasks', post({ title: 'Ship it' }))
  expect(created.status).toBe(201)
  // `tags` got its default, and `ownerEmail` is not in the response schema.
  expect(await created.json()).toEqual({ id: 1, title: 'Ship it', tags: [], done: false })

  await app.request('/tasks', post({ title: 'Tagged', tags: ['home'] }))
  const listed = await app.request('/tasks?tag=home&limit=5')
  expect(await listed.json()).toEqual([{ id: 2, title: 'Tagged', tags: ['home'], done: false }])

  expect(await (await app.request('/tasks/1')).json()).toMatchObject({ id: 1 })
})

test('an invalid request is a 400 that lists every problem', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/tasks/import', post([{ title: '' }], { 'x-import-key': 'short' }))
  expect(response.status).toBe(400)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  const problem = (await response.json()) as { detail: string; errors: Array<{ in: string; path: string }> }
  expect(problem.detail).toBe('Request validation failed')
  expect(problem.errors.map((issue) => `${issue.in}:${issue.path}`)).toEqual([
    'headers:x-import-key',
    'body:0.title',
  ])

  expect((await app.request('/tasks/not-a-number')).status).toBe(400)
  expect((await app.request('/tasks?limit=1000')).status).toBe(400)
})

test('cookies are validated, and a route with `responses` answers with the status of its reply', async () => {
  const app = await createTestApp(options)
  await app.request('/tasks', post({ title: 'Ship it' }))
  const session = { cookie: 'session=0123456789' }

  const now = await app.request('/tasks/export', post({ format: 'json' }, session))
  expect(now.status).toBe(200)
  expect(await now.json()).toEqual({ tasks: [{ id: 1, title: 'Ship it', tags: [], done: false }] })

  const later = await app.request('/tasks/export', post({ format: 'csv' }, session))
  expect(later.status).toBe(202)
  expect(await later.json()).toEqual({ jobId: 'export-for-0123456789' })

  const noCookie = await app.request('/tasks/export', post({ format: 'json' }))
  expect(noCookie.status).toBe(400)
  expect(((await noCookie.json()) as { errors: Array<{ in: string }> }).errors[0]?.in).toBe('cookies')
})

test('a body of another content type is a 415, and one over the limit a 413', async () => {
  const app = await createTestApp(options)

  const text = await app.request('/tasks', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: 'hi',
  })
  expect(text.status).toBe(415)

  const large = post({ format: 'json', padding: 'x'.repeat(2000) }, { cookie: 'session=0123456789' })
  expect((await app.request('/tasks/export', large)).status).toBe(413)
  // The app's limit is 100 KB, so the same size is fine on a route without its own.
  expect((await app.request('/tasks', post({ title: 'x'.repeat(2000) }))).status).toBe(400)
})

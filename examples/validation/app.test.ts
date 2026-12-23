import { createTestApp } from 'hino/testing'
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

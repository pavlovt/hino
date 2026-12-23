import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Articles, options } from './app.js'

const html = { accept: 'text/html' }
const form = (fields: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields).toString(),
})

test('a page is the view rendered with what the handler returns', async () => {
  const app = await createTestApp(options)

  const home = await app.request('/')
  expect(home.headers.get('content-type')).toBe('text/html; charset=UTF-8')
  const page = await home.text()
  expect(page).toContain('<title>Articles · Hino site</title>')
  expect(page).toContain('<a href="/articles/hello">Hello</a>')
  expect(page).toContain('<small>2026-01-05</small>') // a helper from the globals
  expect(page).toContain('You are at /') // a global from the request
})

test('a form is validated like JSON, and answered with a redirect', async () => {
  const app = await createTestApp(options)

  const created = await app.request('/articles', form({ title: 'Second one', body: 'More.' }))
  expect([created.status, created.headers.get('location')]).toEqual([303, '/articles/second-one'])
  expect(await (await app.request('/articles/second-one')).text()).toContain('<h1>Second one</h1>')

  // A title that is too short: the error page, with the issues.
  const refused = await app.request('/articles', form({ title: 'No', body: 'x' }))
  expect(refused.status).toBe(400)
  expect(await refused.text()).toMatch(/<h1>400 Bad Request<\/h1>[\s\S]*<li>title: /)
})

test('errors are pages on a page, and problem documents on the API', async () => {
  const app = await createTestApp(options)

  const page = await app.request('/articles/nope')
  expect(page.status).toBe(404)
  expect(await page.text()).toContain('<p>There is no article &quot;nope&quot;</p>')

  const api = await app.request('/api/articles/nope')
  expect(api.headers.get('content-type')).toBe('application/problem+json')
  expect(await api.json()).toMatchObject({ status: 404, detail: 'There is no article "nope"' })

  // No route at all: a page for a browser, the document for anything else.
  expect(await (await app.request('/nowhere', { headers: html })).text()).toContain('<h1>Not found</h1>')
  expect((await app.request('/nowhere')).headers.get('content-type')).toBe('application/problem+json')
})

test('a page can be tested with a fake for its service', async () => {
  const app = await createTestApp({
    ...options,
    overrides: [{ provide: Articles, useValue: { all: () => [] } }],
  })
  expect(await (await app.request('/')).text()).toContain('<p>Nothing yet.</p>')
})

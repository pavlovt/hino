import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { document as buildDocument, options } from './app.js'

test('the document describes the routes from their schemas', async () => {
  const app = await createTestApp(options)
  const document = (await (await app.request('/openapi.json')).json()) as any

  expect(document.openapi).toBe('3.1.0')
  expect(Object.keys(document.paths)).toEqual(['/books', '/books/{id}']) // the excluded route is absent
  expect(document.components.schemas.Book.properties.title).toEqual({ type: 'string' })

  const list = document.paths['/books'].get
  expect(list).toMatchObject({ tags: ['Books'], summary: 'List books' })
  expect(list.parameters[0]).toMatchObject({ name: 'year', in: 'query', required: false })
  expect(list.security).toBeUndefined()

  const add = document.paths['/books'].post
  expect(add.security).toEqual([{ bearer: [] }])
  expect(Object.keys(add.responses)).toEqual(['201', '400', '401', '403', '413', '415'])
  expect(add.requestBody.content['application/json'].schema.required).toEqual(['title', 'year'])

  expect(document.paths['/books/{id}'].get.responses['404'].description).toBe('No book has this id')
})

test('the Swagger UI page is served', async () => {
  const app = await createTestApp(options)
  const page = await app.request('/docs')
  expect(page.status).toBe(200)
  expect(page.headers.get('content-type')).toContain('text/html')
})

test('the document can be built as a value, without the routes that are left out', async () => {
  const app = await createTestApp(options)
  const { paths } = buildDocument(app) as { paths: Record<string, Record<string, { security?: unknown }>> }
  expect(Object.keys(paths)).toContain('/books/{id}')
  expect(paths['/ops']).toBeUndefined()
  expect(paths['/books/{id}']?.delete?.security).toEqual([{ apiKey: [] }])
})

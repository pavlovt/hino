import { ClientError, refusalIn, refusalOf } from 'hinojs/client'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { clientFor, manifestOf, options } from './app.js'

test('the manifest is the method and path of each route', async () => {
  const app = await createTestApp(options)
  expect(manifestOf(app)).toEqual({
    todos: {
      list: { method: 'GET', path: '/todos' },
      get: { method: 'GET', path: '/todos/:id' },
      add: { method: 'POST', path: '/todos' },
    },
  })
})

test('calls are typed, and go to the app in-process through its own request()', async () => {
  const app = await createTestApp(options)
  // In a test, `fetch` is the app itself. Outside tests, leave it out and give `baseUrl`.
  const client = clientFor(app, { fetch: (url, init) => app.request(url, init) })

  const added = await client.todos.add({ body: { title: 'Write a test' } })
  expect(added).toEqual({ id: 2, title: 'Write a test', done: false })

  const open = await client.todos.list({ query: { done: 'false' } })
  expect(open.map((todo) => todo.title)).toEqual(['Write a test'])

  expect((await client.todos.get({ params: { id: 1 } })).done).toBe(true)

  // These do not compile:
  // @ts-expect-error the body needs a title
  await client.todos.add({ body: {} }).catch(() => {})
  // @ts-expect-error a todo has no `name`
  void added.name
})

test('an error status is a ClientError that carries the problem document', async () => {
  const app = await createTestApp(options)
  const client = clientFor(app, { fetch: (url, init) => app.request(url, init) })

  const error = await client.todos.get({ params: { id: 99 } }).catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(ClientError)
  expect(error).toMatchObject({ status: 404, problem: { detail: 'No todo with id 99' } })
  // What a page shows of it. `undefined` for a fault of the server or of the network.
  expect(refusalOf(error)).toEqual({ status: 404, message: 'No todo with id 99', issues: [] })
  // The same for a call that was sent without the client.
  expect(await refusalIn(await app.request('/todos/99'))).toEqual(refusalOf(error))
})

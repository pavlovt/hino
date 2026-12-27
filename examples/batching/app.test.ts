import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Library, options } from './app.js'

test('50 books with their authors are 2 calls of the database, and 51 without the loader', async () => {
  const app = await createTestApp(options)
  const library = app.get(Library)

  const batched = (await (await app.request('/books')).json()) as Array<{ title: string; author: string }>
  expect(library.calls).toBe(2)

  library.calls = 0
  const oneByOne = await (await app.request('/books/one-by-one')).json()
  expect(library.calls).toBe(51)

  expect(batched).toHaveLength(50)
  expect(batched[11]).toEqual({ title: 'Book 12', author: 'Author 2' })
  expect(batched).toEqual(oneByOne)
})

test('the next request reads again: nothing is kept from one user for another', async () => {
  const app = await createTestApp(options)

  await app.request('/books')
  await app.request('/books')
  expect(app.get(Library).calls).toBe(4)
})

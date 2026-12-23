import { fileURLToPath } from 'node:url'
import { testDatabase } from 'hinojs/drizzle'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { Mailer, NoteService, options, UserService } from './app.js'
import { Database } from './database.js'

// PostgreSQL in memory (PGlite) in the place of the real connection, with the committed
// migrations applied. Every app built with it starts with an empty database.
const migrations = fileURLToPath(new URL('./migrations', import.meta.url))
const testApp = async () =>
  createTestApp({ ...options, overrides: [await testDatabase(Database, { migrations })] })

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const person = (name: string) => ({ email: `${name}@example.com`, name, password: 'correct horse' })

test('a user is stored with a first note, and the event is emitted after the commit', async () => {
  const app = await testApp()

  const created = await app.request('/users', post(person('ada')))
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 1, email: 'ada@example.com', name: 'ada' })

  const read = (await (await app.request('/users/1')).json()) as { notes: { text: string }[] }
  expect(read).toMatchObject({ id: 1, notes: [{ text: 'Welcome, ada' }] })
  expect(JSON.stringify(read)).not.toContain('passwordHash')
  expect(app.get(Mailer).sent).toEqual(['ada@example.com'])
  await app.close()
})

test('a refused insert rolls both tables back, emits nothing and is a 409', async () => {
  const app = await testApp()
  await app.request('/users', post(person('ada')))

  const again = await app.request('/users', post(person('ada')))
  expect(again.status).toBe(409)
  expect(await again.json()).toMatchObject({ title: 'Conflict', detail: 'That email is already registered' })

  expect(await app.get(UserService).count()).toBe(1)
  expect(await app.get(NoteService).count()).toBe(1)
  expect(app.get(Mailer).sent).toHaveLength(1)
  await app.close()
})

test('a page has a cursor for the next one', async () => {
  const app = await testApp()
  for (const name of ['cy', 'ada', 'bob']) await app.request('/users', post(person(name)))

  const first = (await (await app.request('/users?limit=2')).json()) as {
    items: unknown[]
    nextCursor: string
  }
  expect(first.items).toMatchObject([{ name: 'ada' }, { name: 'bob' }])

  const second = await (await app.request(`/users?limit=2&cursor=${first.nextCursor}`)).json()
  expect(second).toMatchObject({ items: [{ name: 'cy' }], nextCursor: null })

  expect((await app.request('/users?limit=1000')).status).toBe(400)
  expect((await app.request('/users?cursor=nonsense')).status).toBe(400)
  await app.close()
})

test('a missing row is a 404, from getById and from a foreign key', async () => {
  const app = await testApp()

  expect((await app.request('/users/99')).status).toBe(404)
  const orphan = await app.request('/users/99/notes', post({ text: 'Hello' }))
  expect(orphan.status).toBe(404)
  expect(await orphan.json()).toMatchObject({ detail: 'No such user' })
  await app.close()
})

test('an edit of a note that someone else changed first is a 409', async () => {
  const app = await testApp()
  await app.request('/users', post(person('ada')))
  const patch = (body: unknown) => ({ ...post(body), method: 'PATCH' })

  // Two people read version 0. The first edit is stored, and the note is at version 1.
  const first = await app.request('/notes/1', patch({ text: 'Hello', version: 0 }))
  expect(await first.json()).toMatchObject({ text: 'Hello', version: 1 })

  const second = await app.request('/notes/1', patch({ text: 'Goodbye', version: 0 }))
  expect(second.status).toBe(409)
  expect((await app.get(NoteService).getById(1)).text).toBe('Hello')

  expect((await app.request('/notes/99', patch({ text: 'x', version: 0 }))).status).toBe(404)
  await app.close()
})

test('without DATABASE_URL the real provider stops the boot', async () => {
  vi.stubEnv('DATABASE_URL', undefined)
  await expect(createTestApp(options)).rejects.toThrow(/DATABASE_URL/)
  vi.unstubAllEnvs()
})

test('the health endpoint asks the database', async () => {
  const app = await testApp()

  expect(await (await app.request('/health')).json()).toMatchObject({ status: 'ok' })
  await app.close()
})

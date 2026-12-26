import { fileURLToPath } from 'node:url'
import { InvalidCursorError, memoryDatabase, StaleRowError } from 'hinojs/drizzle'
import { assertNoRow, assertRow, factory } from 'hinojs/drizzle/factory'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { AuthEnv, Mailer, NoteService, options, UserService } from './app.js'
import { Database } from './database.js'
import { users } from './schema.js'

// PostgreSQL in memory (PGlite) in the place of the real connection, with the committed
// migrations applied. Every app built with it starts with an empty database.
const migrations = fileURLToPath(new URL('./migrations', import.meta.url))
const secret = { provide: AuthEnv, useValue: { JWT_SECRET: 'a secret for tests only, 32 chars' } }
const testApp = async () =>
  createTestApp({ ...options, overrides: [secret, await memoryDatabase(Database, { migrations })] })

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const person = (name: string) => ({ email: `${name}@example.com`, name, password: 'correct horse' })

/** Registers a user and signs in: what to send with a request of theirs. */
async function signedIn(app: Awaited<ReturnType<typeof testApp>>, name: string) {
  await app.request('/users', post(person(name)))
  const { email, password } = person(name)
  const response = await app.request('/users/login', post({ email, password }))
  const { token } = (await response.json()) as { token: string }
  const authorization = `Bearer ${token}`
  return {
    get: (path: string) => app.request(path, { headers: { authorization } }),
    send: (path: string, body: unknown, method = 'POST') =>
      app.request(path, {
        ...post(body),
        method,
        headers: { authorization, 'content-type': 'application/json' },
      }),
  }
}

test('a user is stored with a first note, and the event is emitted after the commit', async () => {
  const app = await testApp()

  const created = await app.request('/users', post(person('ada')))
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 1, email: 'ada@example.com', name: 'ada' })

  const { token } = (await (
    await app.request('/users/login', post({ email: 'ada@example.com', password: 'correct horse' }))
  ).json()) as { token: string }
  const headers = { authorization: `Bearer ${token}` }
  const read = (await (await app.request('/users/me', { headers })).json()) as { notes: { text: string }[] }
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

test('a page has a cursor for the next one, and holds only the caller', async () => {
  const app = await testApp()
  const ada = await signedIn(app, 'ada')
  await signedIn(app, 'bob')
  await ada.send('/notes', { text: 'Second' })
  await ada.send('/notes', { text: 'Third' })

  const first = (await (await ada.get('/notes?limit=2')).json()) as { items: unknown[]; nextCursor: string }
  expect(first.items).toMatchObject([{ text: 'Welcome, ada' }, { text: 'Second' }])
  const second = await (await ada.get(`/notes?limit=2&cursor=${first.nextCursor}`)).json()
  expect(second).toMatchObject({ items: [{ text: 'Third' }], nextCursor: null })
  expect(await (await ada.get('/notes/numbered?page=2&limit=2')).json()).toMatchObject({ total: 3, pages: 2 })

  expect((await ada.get('/notes?limit=1000')).status).toBe(400)
  expect((await ada.get('/notes?cursor=nonsense')).status).toBe(400)
  await app.close()
})

test('a note of somebody else does not exist, and a stranger is not let in', async () => {
  const app = await testApp()
  await signedIn(app, 'ada') // note 1
  const bob = await signedIn(app, 'bob')

  expect((await bob.send('/notes/1', { text: 'Mine now', version: 0 }, 'PATCH')).status).toBe(404)
  expect((await bob.send('/notes/99', { text: 'x', version: 0 }, 'PATCH')).status).toBe(404)
  expect((await app.get(NoteService).getById(1)).text).toBe('Welcome, ada')
  expect((await app.request('/notes')).status).toBe(401)
  expect((await app.request('/users/me')).status).toBe(401)
  const wrong = await app.request('/users/login', post({ email: 'ada@example.com', password: 'no' }))
  expect(wrong.status).toBe(401)
  await app.close()
})

test('an edit of a note that someone else changed first is a 409', async () => {
  const app = await testApp()
  const ada = await signedIn(app, 'ada')
  const edit = (text: string) => ada.send('/notes/1', { text, version: 0 }, 'PATCH')

  // Two tabs read version 0. The first edit is stored, and the note is at version 1.
  expect(await (await edit('Hello')).json()).toMatchObject({ text: 'Hello', version: 1 })
  expect((await edit('Goodbye')).status).toBe(409)
  expect((await app.get(NoteService).getById(1)).text).toBe('Hello')
  await app.close()
})

test('without DATABASE_URL the real provider stops the boot', async () => {
  vi.stubEnv('DATABASE_URL', undefined)
  await expect(createTestApp({ ...options, overrides: [secret] })).rejects.toThrow(/DATABASE_URL/)
  vi.unstubAllEnvs()
})

test('the health endpoint asks the database', async () => {
  const app = await testApp()

  expect(await (await app.request('/health')).json()).toMatchObject({ status: 'ok' })
  await app.close()
})

// Makes rows for a test: each call has a new number, and the table types what is given.
const userFactory = factory(users, (n) => ({
  email: `user${n}@example.com`,
  name: `User ${n}`,
  passwordHash: 'not a real hash',
}))

test('a factory makes rows, and assertRow reads them back', async () => {
  const app = await testApp()
  const { db } = app.get(Database)
  await userFactory.create(db, { name: 'Ana' })
  await userFactory.create(db, { name: 'Bo' })

  expect((await assertRow(db, users, { name: 'Ana' })).passwordHash).toBe('not a real hash')
  await assertNoRow(db, users, { name: 'Cy' })
})

test('a cursor that the app did not give, and an old version, are refused', async () => {
  const app = await testApp()
  await expect(
    app.get(UserService).paginate({ cursor: 'nonsense', limit: 10, orderBy: 'email' }),
  ).rejects.toThrow(InvalidCursorError)

  await app.request('/users', post(person('ada')))
  await expect(app.get(NoteService).edit(1, 1, 'Too late', 99)).rejects.toThrow(StaleRowError)
})

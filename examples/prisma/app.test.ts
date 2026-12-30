import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { signedInAs } from 'hinojs/auth'
import { Outbox, testOutbox } from 'hinojs/outbox/prisma'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { options, WelcomeMail } from './app.js'
import { Database, Env } from './database.js'
import { prismaErrors } from './errors.js'

// The committed migrations, in the order of their names.
const folder = fileURLToPath(new URL('./migrations', import.meta.url))
const migrations = readdirSync(folder, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readFileSync(`${folder}/${entry.name}/migration.sql`, 'utf8'))

// `@prisma/adapter-pg` connects only to a server. PGlite is PostgreSQL in memory, and `PGLiteSocketServer` gives
// it a port on this computer. So the real `Database` provider runs, with its driver, every app starts
// with an empty database, and no PostgreSQL has to be installed, also not in CI.
async function testDatabase() {
  const client = new PGlite()
  for (const sql of migrations) await client.exec(sql)
  // The pool of the app opens several connections; PGlite runs their queries one after another.
  const server = new PGLiteSocketServer({ db: client, host: '127.0.0.1', port: 0, maxConnections: 20 })
  await server.start()
  return {
    client,
    server,
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    async stop() {
      await server.stop()
      await client.close()
    },
  }
}

// The tests are signed in as one user, unless they say otherwise.
const asAda = signedInAs('ada@example.com')

// `testOutbox()` writes the messages and does not send them until `flush()`.
async function testApp(overrides: ReturnType<typeof testOutbox>[] = [testOutbox()]) {
  const database = await testDatabase()
  const app = await createTestApp({
    ...options,
    overrides: [asAda, { provide: Env, useValue: { DATABASE_URL: database.url } }, ...overrides],
  })
  return {
    app,
    database,
    async close() {
      await app.close()
      await database.stop()
    },
  }
}

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const ada = { email: 'ada@example.com', name: 'Ada', password: 'correct horse' }

test('a user is stored with a first note, and read back without the password hash', async () => {
  const { app, close } = await testApp()

  const created = await app.request('/users', post(ada))
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 1, email: 'ada@example.com', name: 'Ada' })

  const read = (await (await app.request('/users/1')).json()) as { notes: { text: string }[] }
  expect(read).toMatchObject({ id: 1, email: 'ada@example.com', notes: [{ text: 'Welcome, Ada' }] })
  expect(JSON.stringify(read)).not.toContain('password')
  await close()
})

test('what the database refuses becomes an HTTP error', async () => {
  const { app, close } = await testApp()
  await app.request('/users', post(ada))

  const again = await app.request('/users', post(ada))
  expect(again.status).toBe(409)
  expect(await again.json()).toMatchObject({ title: 'Conflict', detail: 'That email is already registered' })

  // The refused request added no note: user 1 has one.
  const read = (await (await app.request('/users/1')).json()) as { notes: unknown[] }
  expect(read.notes).toHaveLength(1)

  // An id that no column holds, and a character that no text of PostgreSQL has.
  expect((await app.request('/users/99999999999')).status).toBe(400)
  expect((await app.request('/users/1/notes', post({ text: 'a\u0000b' }))).status).toBe(400)
  expect((await app.request('/users/1/notes', post({ text: 'Hello' }))).status).toBe(201)
  await close()
})

test('a refused second write takes the first one with it', async () => {
  const { app, database, close } = await testApp()
  await app.request('/users', post(ada))
  // No two notes with one text: a second Ada gets past the insert of the user, not of the note.
  await database.client.exec('create unique index on notes (text)')

  const bob = { ...ada, email: 'bob@example.com' }
  expect((await app.request('/users', post(bob))).status).toBe(409)

  // The email is free again. The id 2 went to the row that was rolled back.
  const retry = await app.request('/users', post({ ...bob, name: 'Bob' }))
  expect(retry.status).toBe(201)
  expect(await retry.json()).toMatchObject({ id: 3 })
  await close()
})

test('a raw query that is refused is answered as a model query is', async () => {
  const { app, close } = await testApp()
  await app.request('/users', post(ada))
  const { db } = app.get(Database)

  const error = await db.$executeRaw`
    insert into users (email, name, password_hash) values (${ada.email}, 'Ada', 'x')
  `.catch((error: unknown) => error)
  expect(error).toMatchObject({ code: 'P2010' })
  expect(prismaErrors(error, undefined as never)).toMatchObject({
    status: 409,
    message: 'That email is already registered',
  })
  await close()
})

test('a new user gets a job, stored with the data and sent after the commit', async () => {
  const { app, close } = await testApp()
  const box = app.get(Outbox)

  await app.request('/users', post(ada))
  expect(await box.messages()).toMatchObject([{ kind: 'job', name: 'welcome', payload: { userId: 1 } }])
  // A request that is refused leaves no message behind, for its transaction is rolled back.
  expect((await app.request('/users', post(ada))).status).toBe(409)
  expect(await box.messages()).toHaveLength(1)

  await box.flush()
  expect(await box.messages()).toEqual([])
  await close()
})

test('without testOutbox() the job reaches its consumer by itself', async () => {
  // The consumer is taken at boot, so the spy is there before it.
  const mail = vi.spyOn(WelcomeMail.prototype, 'send')
  const { app, close } = await testApp([])

  await app.request('/users', post(ada))
  await vi.waitFor(() => expect(mail).toHaveBeenCalledWith({ userId: 1 }, expect.anything()), {
    timeout: 7_000,
  })
  await close()
  mail.mockRestore()
})

test('without DATABASE_URL the app does not boot', async () => {
  vi.stubEnv('DATABASE_URL', undefined)
  await expect(createTestApp({ ...options, overrides: [asAda] })).rejects.toThrow(/DATABASE_URL/)
  vi.unstubAllEnvs()
})

test('the health endpoint asks the database, and close() closes the pool', async () => {
  const { app, database } = await testApp()

  expect(await (await app.request('/health')).json()).toMatchObject({ status: 'ok' })
  expect(database.server.getStats().activeConnections).toBeGreaterThan(0)
  await app.close()
  await vi.waitFor(() => expect(database.server.getStats().activeConnections).toBe(0))
  await database.stop()
})

test('the record of somebody else is not found', async () => {
  const { app, close } = await testApp()
  await app.request('/users', post(ada))
  await app.request('/users', post({ ...ada, email: 'bob@example.com', name: 'Bob' }))

  expect((await app.request('/users/2')).status).toBe(404)
  expect((await app.request('/users/2/notes', post({ text: 'Not yours' }))).status).toBe(404)
  await close()
})

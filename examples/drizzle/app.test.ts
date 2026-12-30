import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import type { HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown } from 'hinojs'
import { signedInAs } from 'hinojs/auth'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { options } from './app.js'
import { Database } from './database.js'
import { relations } from './schema.js'

// The provider that takes the place of `Database`: PostgreSQL in memory (PGlite), with the
// committed migrations applied. So a test runs the SQL that production runs, every app
// starts with an empty database, and no server is needed, also not in CI.
class TestDatabase implements HealthIndicator, OnApplicationBootstrap, OnApplicationShutdown {
  readonly client = new PGlite()
  readonly db = drizzle({ client: this.client, relations })

  async onApplicationBootstrap() {
    await migrate(this.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) })
  }

  async checkHealth() {
    await this.db.execute(sql`select 1`)
  }

  async onApplicationShutdown() {
    await this.client.close()
  }
}

// The tests are signed in as one user, unless they say otherwise.
const asAda = signedInAs('ada@example.com')

const testApp = () =>
  createTestApp({ ...options, overrides: [asAda, { provide: Database, useClass: TestDatabase }] })

const post = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})
const ada = { email: 'ada@example.com', name: 'Ada', password: 'correct horse' }

test('a user is stored with a first note, and read back without the password hash', async () => {
  const app = await testApp()

  const created = await app.request('/users', post(ada))
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ id: 1, email: 'ada@example.com', name: 'Ada' })

  const read = (await (await app.request('/users/1')).json()) as { notes: { text: string }[] }
  expect(read).toMatchObject({ id: 1, email: 'ada@example.com', notes: [{ text: 'Welcome, Ada' }] })
  expect(JSON.stringify(read)).not.toContain('passwordHash')
  await app.close()
})

test('what the database refuses becomes an HTTP error in mapError', async () => {
  const app = await testApp()
  await app.request('/users', post(ada))

  const again = await app.request('/users', post(ada))
  expect(again.status).toBe(409)
  expect(await again.json()).toMatchObject({ title: 'Conflict', detail: 'That email is already registered' })

  // The refused request added no note: user 1 has one.
  const read = (await (await app.request('/users/1')).json()) as { notes: unknown[] }
  expect(read.notes).toHaveLength(1)

  expect((await app.request('/users/99/notes', post({ text: 'Hello' }))).status).toBe(404)
  expect((await app.request('/users/1/notes', post({ text: 'Hello' }))).status).toBe(201)
  expect((await app.request('/users/1/notes', post({ text: 7 }))).status).toBe(400)
  await app.close()
})

test('a refused second write takes the first one with it', async () => {
  const app = await testApp()
  await app.request('/users', post(ada))
  // No two notes with one text: a second Ada gets past the insert of the user, not of the note.
  const database = app.get(Database) as unknown as TestDatabase
  await database.client.exec('create unique index on notes (text)')

  const bob = { ...ada, email: 'bob@example.com' }
  expect((await app.request('/users', post(bob))).status).toBe(409)

  // The email is free again. The id 2 went to the row that was rolled back.
  const retry = await app.request('/users', post({ ...bob, name: 'Bob' }))
  expect(retry.status).toBe(201)
  expect(await retry.json()).toMatchObject({ id: 3 })
  await app.close()
})

test('without DATABASE_URL the real provider stops the boot', async () => {
  vi.stubEnv('DATABASE_URL', undefined)
  await expect(createTestApp({ ...options, overrides: [asAda] })).rejects.toThrow(/DATABASE_URL/)
  vi.unstubAllEnvs()
})

test('the health endpoint asks the database, and close() closes it', async () => {
  const app = await testApp()
  const database = app.get(Database) as unknown as TestDatabase

  expect(await (await app.request('/health')).json()).toMatchObject({ status: 'ok' })
  await app.close()
  expect(database.client.closed).toBe(true)
})

test('the record of somebody else is not found', async () => {
  const app = await testApp()
  await app.request('/users', post(ada))
  await app.request('/users', post({ ...ada, email: 'bob@example.com', name: 'Bob' }))

  expect((await app.request('/users/2')).status).toBe(404)
  expect((await app.request('/users/2/notes', post({ text: 'Not yours' }))).status).toBe(404)
  await app.close()
})

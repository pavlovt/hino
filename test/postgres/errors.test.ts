// `databaseErrors()` of `hinojs/postgres` on a driver's own errors, with no ORM and no Drizzle. On PGlite,
// and on the server of POSTGRES_URL with the errors of `pg`, as the `postgres` job of CI runs it.
import { PGlite } from '@electric-sql/pglite'
import { Client } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { Controller, createApp, Post } from '../../src/index.js'
import { databaseErrors } from '../../src/postgres/index.js'

const url = process.env.POSTGRES_URL
const memory = url ? undefined : new PGlite()
// One connection for the whole file, so temporary tables are enough and nothing is left behind.
const server = url ? new Client({ connectionString: url }) : undefined
const query = (statement: string, values: unknown[] = []): Promise<unknown> =>
  server ? server.query(statement, values) : memory!.query(statement, values)

beforeAll(async () => {
  await server?.connect()
  for (const statement of [
    `create temporary table users (id integer primary key,
      email text constraint users_email_unique unique,
      age integer constraint users_age_check check (age > 0), score integer check (score > 0))`,
    'create temporary table notes (user_id integer references users (id))',
    "insert into users (id, email) values (1, 'ada@example.com')",
  ]) {
    await query(statement)
  }
})

afterAll(async () => {
  await server?.end()
  await memory?.close()
})

const status = async (statement: string, values: unknown[] = []) => {
  @Controller('rows')
  class RowController {
    @Post()
    async write() {
      await query(statement, values)
      return { ok: true }
    }
  }
  const app = await createApp({
    controllers: [RowController],
    mapError: databaseErrors({
      users_email_unique: 'That email is already registered',
      users_age_check: 'The age must be positive',
    }),
    logger: false,
  })
  const answer = await app.hono.request('/rows', { method: 'POST' })
  await app.close()
  const body = (await answer.json()) as { detail?: string }
  return [answer.status, body.detail]
}

test('a constraint is a 409, with the detail that it was given', async () => {
  expect(await status("insert into users (id, email) values (2, 'ada@example.com')")).toEqual([
    409,
    'That email is already registered',
  ])
  expect(await status('insert into users (id) values (1)')).toEqual([
    409,
    'A row with these values already exists',
  ])
  expect(await status('insert into notes (user_id) values (99)')).toEqual([
    409,
    'The row refers to a row that does not exist, or other rows still refer to it',
  ])
  expect(await status('insert into users (id, age) values (3, -1)')).toEqual([
    409,
    'The age must be positive',
  ])
})

test('a parameter that is no value of its type is a 400', async () => {
  const refused = [400, 'A value is too large, or not of the form that is needed']
  expect(await status('select * from users where id = $1', ['99999999999'])).toEqual(refused)
  expect(await status('select * from users where email = $1', ['a\u0000b'])).toEqual(refused)
})

test('a check that was not named, and an error that the mapper does not know, stay a 500', async () => {
  expect((await status('insert into users (id, score) values (4, -1)'))[0]).toBe(500)
  expect((await status('select * from nowhere'))[0]).toBe(500)
})

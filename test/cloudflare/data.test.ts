// The connections of `defineDatabase()` where one belongs to a request. The rest is in data.workers.ts.
import { defineRelations } from 'drizzle-orm'
import { integer, pgTable } from 'drizzle-orm/pg-core'
import { afterEach, expect, it, vi } from 'vitest'
import { keepBackground } from '../../src/background.js'
import { defineDatabase } from '../../src/drizzle/index.js'
import { createApp, createToken, inject } from '../../src/index.js'

const relations = defineRelations({ things: pgTable('things', { id: integer().primaryKey() }) })
const URL_OF = createToken<string>('URL_OF')

const setup = () => {
  const connect = vi.fn(() => ({ $client: { url: inject(URL_OF), end: vi.fn() } }) as any)
  const { Database } = defineDatabase(relations, connect)
  const providers = [Database, { provide: URL_OF, useValue: 'postgres://here' }]
  return { connect, Database, make: () => createApp({ providers, logger: false }) }
}

afterEach(() => keepBackground(() => {}))

it('one for each request, made when it is first used, and not closed', async () => {
  let now: object | undefined = { request: 'boot' }
  keepBackground(
    () => {},
    () => now,
  )
  const { connect, Database, make } = setup()
  const app = await make()
  const database = app.get(Database)
  // Kept from the boot on, as a service does it in a field.
  const { root, db } = database as any
  expect(connect).not.toHaveBeenCalled()

  const first = { request: 1 }
  now = first
  const client = root.$client
  expect(client.url).toBe('postgres://here')
  expect(db.$client).toBe(client)
  expect(database.db).toBe(root)
  now = { request: 2 }
  expect(root.$client).not.toBe(client)
  now = first
  expect(root.$client).toBe(client)
  expect(connect).toHaveBeenCalledTimes(2)

  now = undefined
  expect(() => db.$client).toThrow(/outside of a request/)
  await app.close()
  expect(client.end).not.toHaveBeenCalled()
})

it('a client that is a function keeps its members, and is found again for each request', async () => {
  let now = { request: 1 }
  keepBackground(
    () => {},
    () => now,
  )
  // As that of postgres-js: a tag for templates, with methods and options on it.
  const connect = () => {
    const { request } = now
    const sql = (text: string) => `${request}: ${text}`
    const $client = Object.assign(sql, {
      unsafe: (text: string) => sql(`unsafe ${text}`),
      options: { request },
    })
    return { $client, query: { things: { findMany: () => request } }, select: () => request } as any
  }
  const { Database } = defineDatabase(relations, connect)
  const app = await createApp({ providers: [Database], logger: false })
  const { root } = app.get(Database) as any
  const { $client } = root
  const { unsafe } = $client
  const bound = root.select.bind(root)
  for (const request of [1, 2]) {
    now = { request }
    expect($client('a')).toBe(`${request}: a`)
    expect($client.call(undefined, 'a')).toBe(`${request}: a`)
    expect($client.unsafe('b')).toBe(`${request}: unsafe b`)
    expect(unsafe('b')).toBe(`${request}: unsafe b`)
    expect($client.options).toEqual({ request })
    expect('unsafe' in $client).toBe(true)
    expect($client.end).toBeUndefined()
    expect(bound()).toBe(request)
    expect(Object.keys($client)).toEqual(['unsafe', 'options'])
    expect(Object.keys(root)).toEqual(['$client', 'query', 'select'])
    expect(Object.keys(root.query)).toEqual(['things'])
    expect({ ...root.query }.things.findMany()).toBe(request)
  }
})

it('one for the app on Node, made at boot and closed with it', async () => {
  const { connect, Database, make } = setup()
  const app = await make()
  expect(connect).toHaveBeenCalledTimes(1)
  const { root } = app.get(Database) as any
  expect(app.get(Database).root).toBe(root)
  await app.close()
  expect(connect).toHaveBeenCalledTimes(1)
  expect(root.$client.end).toHaveBeenCalledTimes(1)
})

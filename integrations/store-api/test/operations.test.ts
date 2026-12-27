// Every operation of the pages, on the seeded store, with the variables of `scripts/samples.ts`.
import { readdirSync } from 'node:fs'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { operation } from './client.js'
import { names, type SeededStore, seededStore } from './senders.js'

let store: SeededStore
beforeAll(async () => {
  store = await seededStore()
})
afterAll(() => store.app.close())

test('each operation has a sender', () => {
  const files = readdirSync(new URL('../operations/', import.meta.url))
    .map((file) => file.replace('.graphql', ''))
    .filter((name) => !/^subscription /m.test(operation(name)))
  expect(files.sort()).toEqual([...names].sort())
})

test.each(names)('%s', async (name) => {
  const [who] = store.senders[name]!
  const answer = await who().run(name, await store.variablesOf(name))
  expect(answer).not.toHaveProperty('errors')
  expect(answer.status).toBe(200)
  // A field at the start that is null has found nothing, so the operation would have shown nothing.
  for (const [field, value] of Object.entries(answer.data)) expect(value, field).not.toBeNull()
})

/** The queries of the database while `work` runs. */
async function queriesOf(work: () => Promise<unknown>) {
  // `memoryDatabase()` takes no logger, so the driver is watched: see FOUND.md, "Counting queries".
  const spy = vi.spyOn(
    (store.db as unknown as { $client: { query(text: string): unknown } }).$client,
    'query',
  )
  try {
    await work()
    return spy.mock.calls.map(([text]) => text)
  } finally {
    spy.mockRestore()
  }
}

// They need 5 and 8. One more is allowed, since what is collected depends a little on the time.
test.each([
  ['Home', {}, { perCategory: 1 }, 6],
  ['ProductDetails', { slug: 'linen-shirt' }, { slug: 'linen-shirt', reviews: 1 }, 9],
])('%s makes no query for each row of a list', async (name, large, small, most) => {
  const long = await queriesOf(() => store.guest.run(name, large))
  const short = await queriesOf(() => store.guest.run(name, small))
  expect(long.length).toBeGreaterThan(0)
  expect(long.length).toBeLessThanOrEqual(most)
  expect(short.length).toBeLessThanOrEqual(long.length)
})

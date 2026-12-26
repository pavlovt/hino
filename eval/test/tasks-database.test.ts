import { expect, test, vi } from 'vitest'
import { others, verify, withDatabase } from './solutions.js'

// Starting PostgreSQL takes seconds, so the tests share one, which is emptied for each app. The
// container and `pnpm eval verify` give each app a new one.
vi.mock('@electric-sql/pglite', async (original) => {
  const module = await original<typeof import('@electric-sql/pglite')>()
  const database = new module.PGlite()
  await database.waitReady
  database.close = async () => {}
  return {
    ...module,
    PGlite: function PGlite() {
      // In the queue of the database, before what the app asks for.
      void database.exec('drop schema public cascade; create schema public')
      return database
    },
  }
})

test('the tasks are thirty, a third of them hard', () => {
  const levels = [...others, ...withDatabase].map(({ hidden }) => hidden.level)
  expect(levels).toHaveLength(30)
  for (const level of ['easy', 'medium', 'hard']) {
    expect(levels.filter((one) => one === level).length).toBeGreaterThanOrEqual(9)
  }
})
verify(withDatabase)

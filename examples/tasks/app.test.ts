import { runCommand, UsageError } from 'hinojs/tasks'
import { createTestApp } from 'hinojs/testing'
import { afterEach, expect, test, vi } from 'vitest'
import { options, Users, Welcomes } from './app.js'
import { commands } from './commands.js'

afterEach(() => vi.restoreAllMocks())

const app = () => createTestApp({ ...options, serve: false })

test('seed adds users, and the listeners of the app hear it', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const testApp = await app()
  await runCommand(testApp, commands.seed, ['--count', '2', 'example.org'])
  expect(testApp.get(Users).rows.map((user) => user.email)).toEqual([
    'user1@example.org',
    'user2@example.org',
  ])
  expect(testApp.get(Welcomes).sent).toHaveLength(2)
  await testApp.close()
})

test('a number that is not one is refused', async () => {
  const testApp = await app()
  await expect(runCommand(testApp, commands.seed, ['--count', 'many'])).rejects.toThrow(UsageError)
  expect(testApp.get(Users).rows).toEqual([])
  await testApp.close()
})

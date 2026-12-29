// What a page of the tracker with Angular answers while the API cannot reach its database.
import { type ChildProcess, spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const SECRET = 'only-for-the-browser-tests-0123456789'
const address = 'http://localhost:4134'
let server: ChildProcess

test.beforeAll(async () => {
  server = spawn(process.execPath, ['dist/tracker-angular/server/server.mjs'], {
    cwd: join(import.meta.dirname, '../angular'),
    stdio: 'ignore',
    // Nothing listens there.
    env: { ...process.env, PORT: '4134', APP_URL: address, BETTER_AUTH_SECRET: SECRET, DATABASE_URL: 'postgres://nobody@127.0.0.1:9/none' },
  })
  await expect
    .poll(() => fetch(`${address}/api/me`).then(({ status }) => status, () => 0), { timeout: 50_000 })
    .not.toBe(0)
})
test.afterAll(() => {
  server.kill()
})

test('a page says that something is wrong, and does not lead to the sign-in', async ({ page, context }) => {
  // Signed as better-auth does it, or the API would not ask the database who this is.
  const signature = createHmac('sha256', SECRET).update('a-session').digest('base64')
  await context.addCookies([
    { name: 'better-auth.session_token', value: encodeURIComponent(`a-session.${signature}`), url: address },
  ])
  expect((await context.request.get(`${address}/api/me`)).status()).toBeGreaterThanOrEqual(500)

  const answer = await page.goto(`${address}/projects`)
  expect(answer?.status()).toBe(503)
  expect(answer?.headers().location).toBeUndefined()
  await expect(page).toHaveURL(`${address}/projects`)
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
})

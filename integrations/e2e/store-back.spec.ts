// What Back shows in the stores after a sign-out, when the browser has kept the page.
import { type Browser, expect, test } from '@playwright/test'
import { goBack, needsBackCache, noteRestored, withBackCache } from './back.js'

test.use(withBackCache)

/** Signs up, leaves the account's page for a new document and signs out there. Back then has that page. */
async function signedOutBehind(browser: Browser, email = 'zelda@example.com', before?: () => void) {
  const page = await (await browser.newContext()).newPage()
  await noteRestored(page)
  if (before) await page.addInitScript(before)
  await page.goto('/sign-up?next=%2Faccount')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill('Zelda')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Create the account' }).click()
  await expect(page.getByRole('main')).toContainText(email)

  // The address bar loads a new document, so the browser may keep this one.
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  return page
}

test('Back after a sign-out does not show the account of who has left', async ({ browser }) => {
  needsBackCache()
  const page = await signedOutBehind(browser)
  let restored: string | null = null
  for (let i = 0; i < 3 && new URL(page.url()).pathname === '/'; i++) restored = await goBack(page)
  // An app that fetches in the browser is one document, and is kept. The pages of SvelteKit say `no-store`.
  if (test.info().project.name !== 'store') expect(restored).toBe('/account')
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(/zelda/i)).toHaveCount(0)
})

test('Back after a sign-out shows no name while the API has not answered', async ({ browser }) => {
  needsBackCache()
  // The pages of SvelteKit say `no-store`, so the browser keeps none of them.
  test.skip(test.info().project.name === 'store', 'only the apps that fetch in the browser keep a page')
  // No request of a page that comes back is answered. Not `page.route()`, which does not reach such a page.
  const page = await signedOutBehind(browser, 'zelda.held@example.com', () => {
    const { fetch } = window
    let back = false
    addEventListener('pageshow', (event) => {
      back ||= event.persisted
    })
    window.fetch = (...request) => (back ? new Promise<Response>(() => {}) : fetch(...request))
  })
  expect(await goBack(page)).toBe('/account')
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(/zelda/i)).toHaveCount(0)
})

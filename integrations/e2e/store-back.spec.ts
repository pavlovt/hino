// What Back shows in the stores after a sign-out, when the browser has kept the page.
import { expect, test } from '@playwright/test'
import { goBack, needsBackCache, noteRestored, withBackCache } from './back.js'

test.use(withBackCache)

test('Back after a sign-out does not show the account of who has left', async ({ browser }) => {
  needsBackCache()
  const page = await (await browser.newContext()).newPage()
  await noteRestored(page)
  await page.goto('/sign-up?next=%2Faccount')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill('Zelda')
  await page.getByLabel('Email').fill('zelda@example.com')
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Create the account' }).click()
  await expect(page.getByRole('main')).toContainText('zelda@example.com')

  // The address bar loads a new document, so the browser may keep this one.
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  let restored: string | null = null
  for (let i = 0; i < 3 && new URL(page.url()).pathname === '/'; i++) restored = await goBack(page)
  // An app that fetches in the browser is one document, and is kept. The pages of SvelteKit say `no-store`.
  if (test.info().project.name !== 'store') expect(restored).toBe('/account')
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/)
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(/zelda/i)).toHaveCount(0)
})

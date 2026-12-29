// What Back shows after a sign-out, when the browser has kept the page. In all four apps.
import { expect, test } from '@playwright/test'
import { goBack, needsBackCache, noteRestored, withBackCache } from './back.js'

test.use(withBackCache)

test('Back after a sign-out does not show the page of who has left', async ({ browser }) => {
  needsBackCache()
  const page = await (await browser.newContext()).newPage()
  await noteRestored(page)
  await page.goto('/sign-up')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill('Cleo')
  await page.getByLabel('Email').fill(`cleo+${test.info().repeatEachIndex}@example.com`)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await page.getByLabel('Name').fill('Secret plan')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Secret plan' })).toBeVisible()
  await page.waitForLoadState('load')

  // The address bar loads a new document, so the browser may keep this one.
  await page.goto('/projects')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  // Past the list of projects, to the page that the address bar left.
  await goBack(page, 2)
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByText(/Cleo|Secret plan/)).toHaveCount(0)
})

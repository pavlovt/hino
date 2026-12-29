// What only the trackers with Nuxt and Angular have: they keep who is signed in while one page leads to the next.
import { type BrowserContext, expect, type Page, test } from '@playwright/test'

async function enter(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage()
  await page.goto('/sign-up')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(`${name.toLowerCase()}+${test.info().testId}-${test.info().repeatEachIndex}@example.com`)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await expect(page.getByRole('banner')).toContainText(name)
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  return page
}

async function createProject(page: Page, name: string) {
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('link', { name: 'Members and settings' })).toBeVisible()
}

test('somebody else signs in, in another tab: the next page of the first is theirs', async ({ context }) => {
  const first = await enter(context, 'Ada')
  await createProject(first, 'Only for Ada')
  await first.getByRole('link', { name: 'Tracker' }).click()
  await expect(first.getByRole('link', { name: 'Only for Ada' })).toBeVisible()
  await first.getByRole('link', { name: 'Only for Ada' }).click()
  await expect(first.getByRole('link', { name: 'Members and settings' })).toBeVisible()

  const second = await context.newPage()
  await second.goto('/projects')
  await second.waitForLoadState('networkidle')
  await second.getByRole('button', { name: 'Sign out' }).click()
  await expect(second.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await second.close()
  await enter(context, 'Bob')

  await first.getByRole('link', { name: 'Tracker' }).click()
  await expect(first.getByRole('banner')).toContainText('Bob')
  await expect(first.getByText('You have no projects yet')).toBeVisible()
  await expect(first.getByText('Ada')).toHaveCount(0)
  await createProject(first, 'From the first tab')
  await expect(first.getByRole('banner')).toContainText('Bob')
})

test('signed out in another tab: the next page is the sign-in', async ({ context }) => {
  const first = await enter(context, 'Grace')
  await createProject(first, 'Compiler')
  expect((await context.request.post('/api/auth/sign-out', { data: {}, headers: { origin: test.info().project.use.baseURL! } })).ok()).toBe(true)
  // Longer than the answer about who is here is kept.
  await first.waitForTimeout(1100)
  await first.getByRole('link', { name: 'Tracker' }).click()
  await expect(first.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await expect(first.getByRole('banner')).not.toContainText('Grace')
})

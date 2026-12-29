// What only the tracker with Angular has: a cache in the browser, and pages that load themselves again.
import { expect, type Page, test } from '@playwright/test'

const email = (name: string) => `${name.toLowerCase()}+${test.info().testId}-${test.info().repeatEachIndex}@example.com`

/** From the sign-up page. It loads no page, so the client in the browser stays the same one. */
async function signUp(page: Page, name: string) {
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(email(name))
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await expect(page.getByRole('banner')).toContainText(name)
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
}

async function start(page: Page, name: string) {
  await page.goto('/sign-up')
  await page.waitForLoadState('networkidle')
  await signUp(page, name)
}

/** Gives the address of the board. */
async function createProject(page: Page, name: string) {
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('link', { name: 'Members and settings' })).toBeVisible()
  return page.url()
}

const unavailable = { status: 503, json: { title: 'Service Unavailable', status: 503 } }

test('a second person on the same tab sees nothing of the first', async ({ page }) => {
  await start(page, 'Carla')
  const board = await createProject(page, 'Only for Carla')
  await page.getByRole('link', { name: 'Tracker' }).click()
  await expect(page.getByRole('link', { name: 'Only for Carla' })).toBeVisible()

  let loads = 0
  page.on('request', (request) => {
    if (request.isNavigationRequest()) loads++
  })
  // Everything that the page shows from now on, also for a moment only.
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: string[] }).seen = [document.body.innerText])
    new MutationObserver(() => seen.push(document.body.innerText)).observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    })
  })
  await page.getByRole('link', { name: 'Sign up' }).click()
  await signUp(page, 'Dario')
  await expect(page.getByText('You have no projects yet')).toBeVisible()
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen.join('\n'))
  expect(seen).toContain('Dario')
  expect(seen).not.toContain('Carla')
  expect(loads).toBe(0)

  expect((await page.goto(board))?.status()).toBe(404)
})

test('a page stays when loading it again fails, and goes when it is refused', async ({ page }) => {
  await start(page, 'Elena')
  await createProject(page, 'Garden')
  await page.getByLabel('New task').fill('Plant a tree')
  await page.getByRole('button', { name: 'Add task' }).click()
  // The board follows the project already, and the page of the task takes its stream over.
  await page.getByRole('link', { name: 'Plant a tree' }).click()
  await expect(page.getByRole('heading', { name: 'Plant a tree' })).toBeVisible()
  const task = `/api/tasks/${page.url().split('/').pop()}`
  await page.getByLabel('Description').fill('Not saved yet')

  // Somebody's comment arrives as an event, and the API fails for a while.
  const comment = async (text: string) =>
    expect((await page.request.post(`${task}/comments`, { data: { text } })).ok()).toBe(true)
  await page.route(`**${task}`, (route) => route.fulfill(unavailable))
  const failed = page.waitForResponse((response) => response.url().endsWith(task) && response.status() === 503)
  await comment('While it fails')
  await failed
  // Two frames, for the page to show what it makes of that.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeHidden()
  await expect(page.getByLabel('Description')).toHaveValue('Not saved yet')

  // It still follows the project: the next change brings both.
  await page.unroute(`**${task}`)
  await comment('It works again')
  await expect(page.getByRole('article').filter({ hasText: 'While it fails' })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'It works again' })).toBeVisible()
  await expect(page.getByLabel('Description')).toHaveValue('Not saved yet')

  expect((await page.request.delete(task)).ok()).toBe(true)
  await expect(page.getByRole('heading', { name: 'Not found' })).toBeVisible()
})

test('a failure says so, and can be tried again', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await start(page, 'Fatima')
  await createProject(page, 'Harbour')

  for (const way of ['Try again', 'Your projects']) {
    // A write, so that the list is asked for again: it is kept for a few seconds.
    await page.getByLabel('New task').fill('Paint the boats')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByLabel('New task')).toHaveValue('')
    await page.route('**/api/projects', (route) => route.fulfill(unavailable))
    await page.getByRole('link', { name: 'Tracker' }).click()
    await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
    await page.unroute('**/api/projects')
    await page.getByText(way, { exact: true }).click()
    await expect(page.getByRole('link', { name: 'Harbour' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.getByRole('link', { name: 'Harbour' }).click()
    await expect(page.getByRole('link', { name: 'Members and settings' })).toBeVisible()
  }

  await page.route('**/api/auth/sign-out', (route) => route.fulfill(unavailable))
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('banner').getByRole('alert')).toHaveText('Something went wrong')
  await page.unroute('**/api/auth/sign-out')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  expect(errors).toEqual([])
})

test('an address that cannot be read is no error of the server', async ({ baseURL }) => {
  for (const path of ['/%', '/projects/%zz', '//anything', '/.//x', '/%zz.js']) {
    expect((await fetch(baseURL + path, { redirect: 'manual' })).status, path).toBe(400)
  }
})

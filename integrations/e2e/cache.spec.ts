import { type Browser, expect, type Page, test } from '@playwright/test'

/**
 * Writes down what a page asks the server for: calls of the API, and in Next.js the pages that the
 * server draws again. Not the stream of changes, and not what Next.js fetches ahead for a link.
 * `during` gives what was asked while something was done, with the ids left out.
 */
function watch(page: Page) {
  let asked: string[] = []
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    const headers = request.headers()
    const call = `${request.method()} ${pathname}${search}`.replace(/[\da-f]{8}-[\da-f-]{27}/g, 'ID')
    if (pathname.startsWith('/api/')) {
      if (!pathname.endsWith('/changes')) asked.push(call)
    } else if (headers.rsc && !headers['next-router-prefetch']) asked.push(`page: ${call}`)
  })
  return async (work: () => Promise<unknown>) => {
    asked = []
    await work()
    // A request too many would come after the page has shown what it knows.
    await page.waitForTimeout(700)
    return asked
  }
}

/** A project with two tasks, its board open and followed. */
async function openBoard(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/sign-up')
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill('Ana')
  await page.getByLabel('Email').fill(`${test.info().testId}-${test.info().repeatEachIndex}@example.com`)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await page.getByLabel('Name').fill('Website')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible()
  for (const title of ['Write the texts', 'Draw the logo']) {
    await page.getByLabel('New task').fill(title)
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByRole('link', { name: title })).toBeVisible()
  }
  // The page also hears of its own changes, a moment later.
  await page.waitForTimeout(700)
  return page
}

/** Loads the board anew, and waits until it follows the project. */
async function load(page: Page) {
  const following = page.waitForResponse(/\/changes$/)
  await page.goto(page.url())
  await following
}

async function filter(page: Page, search: string, shown: string, hidden?: string) {
  await page.getByLabel('Search tasks').fill(search)
  await page.getByRole('button', { name: 'Filter' }).click()
  await expect(page.getByRole('link', { name: shown })).toBeVisible()
  if (hidden) await expect(page.getByRole('link', { name: hidden })).toBeHidden()
}

test('a filter that was shown before is not asked for again', async ({ browser }) => {
  const page = await openBoard(browser)
  const during = watch(page)
  // The answers came with the page.
  expect(await during(() => load(page))).toEqual([])

  const texts = 'GET /api/projects/ID/tasks?search=texts'
  expect(await during(() => filter(page, 'texts', 'Write the texts', 'Draw the logo'))).toEqual([texts])
  expect(await during(() => filter(page, '', 'Draw the logo'))).toEqual([])
  expect(await during(() => filter(page, 'texts', 'Write the texts', 'Draw the logo'))).toEqual([])
  expect(
    await during(async () => {
      await page.goBack()
      await expect(page.getByRole('link', { name: 'Draw the logo' })).toBeVisible()
    }),
  ).toEqual([])

  // Somebody adds a task elsewhere. What the page shows is asked for again, and so is the filter after it.
  const board = new URL(page.url())
  const add = await page.request.post(`/api${board.pathname}/tasks`, {
    data: { title: 'Correct the texts' },
    headers: { origin: board.origin },
  })
  expect(add.ok()).toBe(true)
  await expect(page.getByRole('link', { name: 'Correct the texts' })).toBeVisible()
  await page.waitForTimeout(700)
  expect(await during(() => filter(page, 'texts', 'Correct the texts', 'Draw the logo'))).toEqual([texts])
})

test('the pages of a project share their answers', async ({ browser }) => {
  // In Next.js a link brings a page that the server has drawn: one request, with its answers in it.
  test.skip(test.info().project.name === 'nextjs', 'only the board has its answers in the browser')
  const page = await openBoard(browser)
  const during = watch(page)
  await load(page)

  const board = async () => {
    await page.getByRole('link', { name: 'Website' }).click()
    await expect(page.getByRole('link', { name: 'Draw the logo' })).toBeVisible()
  }
  const settings = async () => {
    await page.getByRole('link', { name: 'Members and settings' }).click()
    await expect(page.getByRole('heading', { name: 'Members and settings' })).toBeVisible()
  }
  const task = async () => {
    await page.getByRole('link', { name: 'Write the texts' }).click()
    await expect(page.getByRole('heading', { name: 'Write the texts' })).toBeVisible()
  }
  expect(await during(settings)).toEqual([])
  expect(await during(board)).toEqual([])
  expect(await during(task)).toEqual(['GET /api/tasks/ID'])
  expect(await during(board)).toEqual([])
  expect(await during(task)).toEqual([])
})

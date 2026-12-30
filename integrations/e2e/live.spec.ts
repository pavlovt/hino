// For the thin checks of `tracker-client`, which have the sign-in and the board of a project and no other page. What
// they have no page for is done through the API.
import { type Browser, expect, type Page, test } from '@playwright/test'

const password = 'correct horse battery'

/** Somebody who has an account, with a browser of their own that is signed out. */
async function person(browser: Browser, name: string, errors: string[]) {
  const context = await browser.newContext()
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
  const email = `${name.toLowerCase()}+${test.info().testId}-${test.info().repeatEachIndex}@example.com`
  const post = async (path: string, data: unknown) => {
    const answer = await context.request.post(path, { data, headers: { origin: test.info().project.use.baseURL! } })
    expect(answer.ok(), `${path}: ${answer.status()}`).toBe(true)
    return answer
  }
  await post('/api/auth/sign-up/email', { name, email, password })
  return { name, email, page, context, post }
}

/** Through the form of the sign-in, to which the board leads whoever is not signed in. */
async function openBoard({ name, email, page, context }: Awaited<ReturnType<typeof person>>, board: string) {
  await context.clearCookies()
  await page.goto(board)
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('banner')).toContainText(name)
  const following = page.waitForResponse(/\/changes$/)
  await page.goto(board)
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible()
  await following
}

const add = async (page: Page, title: string) => {
  await page.getByLabel('New task').fill(title)
  await page.getByRole('button', { name: 'Add task' }).click()
}

test('a task that one adds appears on the board of the other', async ({ browser }) => {
  const errors: string[] = []
  const ana = await person(browser, 'Ana', errors)
  const ben = await person(browser, 'Ben', errors)
  const { id } = (await (await ana.post('/api/projects', { name: 'Website' })).json()) as { id: string }
  await ana.post(`/api/projects/${id}/members`, { email: ben.email })
  const board = `/projects/${id}`
  await openBoard(ana, board)
  await openBoard(ben, board)

  let loads = 0
  ben.page.on('load', () => loads++)
  const todo = (page: Page) => page.getByRole('region', { name: 'To do' })
  await add(ana.page, 'Write the texts')
  await expect(todo(ana.page).getByRole('link', { name: 'Write the texts' })).toBeVisible()
  await expect(ana.page.getByLabel('New task')).toHaveValue('')
  await expect(todo(ben.page).getByRole('link', { name: 'Write the texts' })).toBeVisible()

  // The other way, by a button that has the version of the task as Ben was told it, while Ana is typing.
  await ana.page.getByLabel('New task').fill('Draw the')
  const card = (page: Page) => page.getByRole('listitem').filter({ hasText: 'Write the texts' })
  await card(ben.page).getByRole('button', { name: 'Done' }).click()
  await expect(ana.page.getByRole('region', { name: 'Done' }).getByRole('link', { name: 'Write the texts' })).toBeVisible()
  await expect(ana.page.getByLabel('New task')).toHaveValue('Draw the')
  expect(loads).toBe(0)

  await ben.page.getByRole('button', { name: 'Sign out' }).click()
  await expect(ben.page).toHaveURL(/\/sign-in$/)
  await expect(ben.page.getByText('Write the texts')).toHaveCount(0)
  // Back loads the page anew that was there before the board. The browser would give its own copy of `/api/me` there,
  // which is Ben, unless it was told to keep none.
  await ben.page.goBack()
  await expect(ben.page).toHaveURL(/\/projects$/)
  await expect(ben.page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(ben.page.getByText('Ben')).toHaveCount(0)
  expect(errors).toEqual([])
})

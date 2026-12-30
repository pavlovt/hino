import { readFile } from 'node:fs/promises'
import { type Browser, expect, type Page, test } from '@playwright/test'

/** The app is drawn in the browser alone: no server renders a page, so a document has no status and no content of its own. */
const inBrowser = () => test.info().project.name === 'react'

/**
 * An address of its own in each repetition of `--repeat-each`: the server, with its users, stays
 * between them. Next.js runs in production mode, where Better Auth also limits how often one can sign up.
 */
const email = (name: string) => `${name.toLowerCase()}+${test.info().repeatEachIndex}@example.com`

/**
 * Loads a project's board and waits until it has hydrated: the hydration writes over what was typed
 * into a field before it. The page follows the project's changes from then on, so its request for
 * them says that it is ready.
 */
async function openBoard(page: Page, board: string) {
  const following = page.waitForRequest(/\/changes$/)
  await page.goto(board)
  await following
}

/** A browser of its own for each person. Fails the test when a page logs an error. */
async function signUp(browser: Browser, name: string, errors: string[]): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  page.on('pageerror', (error) => errors.push(`${name}: ${error.message}`))
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByRole('link', { name: 'Sign up' }).click()
  await expect(page.getByRole('heading', { name: 'Sign up' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(email(name))
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText(name)
  return page
}

test('two people work on a project', async ({ browser, request }) => {
  const errors: string[] = []
  const ana = await signUp(browser, 'Ana', errors)
  const ben = await signUp(browser, 'Ben', errors)

  // A project, and an empty name that the API refuses.
  await ana.getByLabel('Name').fill('   ')
  await ana.getByRole('button', { name: 'Create project' }).click()
  await expect(ana.getByRole('alert').filter({ hasText: 'Give the project a name' })).toBeVisible()
  await ana.getByLabel('Name').fill('Website')
  await ana.getByLabel('Description').fill('The new one')
  await ana.getByRole('button', { name: 'Create project' }).click()
  await expect(ana.getByRole('heading', { name: 'Website' })).toBeVisible()
  const board = ana.url()

  // Ben is not a member yet: the page says "not found", with that status. An app that is drawn in the browser has
  // one document for every address, so there it only says so.
  expect((await ben.goto(board))?.status()).toBe(inBrowser() ? 200 : 404)
  await expect(ben.getByRole('heading', { name: 'Not found' })).toBeVisible()

  await ana.getByRole('link', { name: 'Members and settings' }).click()
  await ana.getByLabel('Email of somebody').fill('nobody@example.com')
  await ana.getByRole('button', { name: 'Add member' }).click()
  await expect(ana.getByRole('alert').filter({ hasText: 'Nobody has signed up' })).toBeVisible()
  await ana.getByLabel('Email of somebody').fill(email('Ben'))
  await ana.getByRole('button', { name: 'Add member' }).click()
  await expect(ana.getByRole('listitem').filter({ hasText: 'Ben' })).toBeVisible()
  await ana.getByRole('link', { name: 'Website' }).click()

  // The first answer already has the content: it is rendered on the server, with Ben's session.
  if (!inBrowser()) {
    const html = await (await ben.request.get(board)).text()
    expect(html).toContain('Website')
  }

  // Ben has the board open, and sees Ana's task without loading the page again.
  await openBoard(ben, board)
  await ana.getByLabel('New task').fill('Write the texts')
  await ana.getByRole('button', { name: 'Add task' }).click()
  await expect(ana.getByLabel('To do').getByText('Write the texts')).toBeVisible()
  await expect(ana.getByLabel('New task')).toHaveValue('')
  await expect(ben.getByLabel('To do').getByText('Write the texts')).toBeVisible()
  await ana.getByLabel('To do').getByRole('button', { name: 'In progress' }).click()
  await expect(ben.getByLabel('In progress').getByText('Write the texts')).toBeVisible()

  // Ben fills the task in.
  await ben.getByRole('link', { name: 'Write the texts' }).click()
  await ben.getByLabel('Description').fill('Home and contact')
  await ben.getByLabel('Assigned to').selectOption({ label: 'Ben' })
  await ben.getByLabel('Due').fill('2027-03-01')
  await ben.getByRole('button', { name: 'Save' }).click()
  await expect(ana.getByText('Ben, due 2027-03-01')).toBeVisible()
  await ben.getByLabel('Your comment').fill('Started <b>today</b>')
  await ben.getByRole('button', { name: 'Comment', exact: true }).click()
  await expect(ben.getByRole('article')).toContainText('Started <b>today</b>')
  await expect(ben.getByLabel('Your comment')).toHaveValue('')

  // What Ben has typed and not saved stays when somebody else's comment arrives.
  await ben.getByLabel('Description').fill('Not saved yet')
  await ben.getByLabel('Status').selectOption({ label: 'Done' })
  await ana.getByRole('link', { name: 'Write the texts' }).click()
  await ana.getByLabel('Your comment').fill('Good luck')
  await ana.getByRole('button', { name: 'Comment', exact: true }).click()
  await expect(ben.getByRole('article').filter({ hasText: 'Good luck' })).toBeVisible()
  await expect(ben.getByLabel('Description')).toHaveValue('Not saved yet')
  await expect(ben.getByLabel('Status')).toHaveValue('done')
  await openBoard(ana, board)

  // A file, there and back.
  await ben.getByLabel('File, at most 5 MB').setInputFiles({
    name: 'plän.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('two pages'),
  })
  await ben.getByRole('button', { name: 'Attach' }).click()
  const [download] = await Promise.all([ben.waitForEvent('download'), ben.getByRole('link', { name: 'plän.txt' }).click()])
  expect(download.suggestedFilename()).toBe('plän.txt')
  expect(await readFile(await download.path(), 'utf8')).toBe('two pages')

  // Search is in the URL, so the page can be sent to somebody.
  await ana.getByLabel('Search tasks').fill('nothing like it')
  await ana.getByRole('button', { name: 'Filter' }).click()
  await expect(ana).toHaveURL(/search=nothing/)
  await expect(ana.getByText('Write the texts')).toBeHidden()
  await ana.goto(`${board}?search=texts`)
  await expect(ana.getByText('Write the texts')).toBeVisible()

  // The API is the same one, for anybody who has no session too.
  expect((await request.get('/api/projects')).status()).toBe(401)
  expect(await (await request.get('/api/me')).json()).toEqual({ user: null })

  await openBoard(ana, board)
  await ana.getByRole('link', { name: 'Members and settings' }).click()
  await ana.getByRole('button', { name: 'Delete project' }).click()
  await expect(ana.getByText('You have no projects yet')).toBeVisible()
  // Ben still had the task open. It is gone, and the page says so.
  await expect(ben.getByRole('heading', { name: 'Not found' })).toBeVisible()

  await ana.getByRole('button', { name: 'Sign out' }).click()
  await expect(ana.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await ana.goto('/projects')
  await expect(ana).toHaveURL(/\/sign-in$/)
  expect(errors).toEqual([])
})

test('a sign-out that fails says so', async ({ browser }) => {
  // better-auth limits how many sign up within ten seconds, and the tests before this one have.
  await new Promise((resolve) => setTimeout(resolve, 11_000))
  const page = await signUp(browser, 'Dora', [])
  await page.route('**/api/auth/sign-out', (route) =>
    route.fulfill({ status: 503, json: { title: 'Service Unavailable', status: 503 } }),
  )
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('banner').getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/projects$/)
  // Without an answer at all, better-auth's client throws.
  await page.unroute('**/api/auth/sign-out')
  await page.route('**/api/auth/sign-out', (route) => route.abort())
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('banner').getByRole('alert')).toBeVisible()
  await page.unroute('**/api/auth/sign-out')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
})

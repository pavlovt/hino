import { type Browser, expect, type Page, test } from '@playwright/test'

/** The app is drawn in the browser alone: no server renders a page, so a document has no status and no content of its own. */
const inBrowser = () => test.info().project.name === 'react'

/**
 * Writes down what a page asks the server for: calls of the API, and in Next.js the pages that the
 * server draws again. Not the stream of changes, and not what Next.js fetches ahead for a link.
 * `during` gives what was asked while something was done, with the ids left out. `except` is a call that does not
 * count: each page asks who is here, unless one did a second ago.
 */
function watch(page: Page, except?: string) {
  let asked: string[] = []
  page.on('request', (request) => {
    const { pathname, search } = new URL(request.url())
    const headers = request.headers()
    const call = `${request.method()} ${pathname}${search}`.replace(/[\da-f]{8}-[\da-f-]{27}/g, 'ID')
    if (pathname.startsWith('/api/')) {
      if (!pathname.endsWith('/changes') && call !== except) asked.push(call)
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

/** Fills in the sign-up page, which is open. */
async function signUp(page: Page, name: string) {
  await expect(page.getByRole('heading', { name: 'Sign up' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Name').fill(name)
  await page.getByLabel('Email').fill(`${name}-${test.info().testId}-${test.info().repeatEachIndex}@example.com`)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Sign up' }).click()
  // Next.js runs in production mode, where Better Auth limits how often one can sign up: three in ten seconds.
  const projects = page.getByRole('heading', { name: 'Projects' })
  const tooMany = page.getByText('Too many requests')
  await expect(projects.or(tooMany)).toBeVisible()
  if (await tooMany.isVisible()) {
    await page.waitForTimeout(10_500)
    await page.getByRole('button', { name: 'Sign up' }).click()
  }
  await expect(projects).toBeVisible()
  await expect(page.getByRole('banner')).toContainText(name)
}

/** A project with two tasks, its board open and followed. */
async function openBoard(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/sign-up')
  await signUp(page, 'Ana')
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
  // First what goes: what stays was there before the filter too.
  if (hidden) await expect(page.getByRole('link', { name: hidden })).toBeHidden()
  await expect(page.getByRole('link', { name: shown })).toBeVisible()
}

test('a filter that was shown before is not asked for again', async ({ browser }) => {
  const page = await openBoard(browser)
  const during = watch(page)
  // The answers came with the page. Where the browser draws it, it asks for them, each once.
  const loaded = await during(() => load(page))
  if (inBrowser()) expect(loaded.toSorted()).toEqual([...new Set(loaded)].toSorted())
  else expect(loaded).toEqual([])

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
  await expect(page.getByLabel('Search tasks')).toHaveValue('')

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
  const during = watch(page, 'GET /api/me')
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

test('a write loads what is shown once', async ({ browser }) => {
  // The page also hears of its own change on the stream. The event has the id of the write, so nothing is asked for
  // a second time.
  const next = test.info().project.name === 'nextjs'
  const [project, tasks, task] = ['GET /api/projects/ID', 'GET /api/projects/ID/tasks', 'GET /api/tasks/ID']
  const page = await openBoard(browser)
  const during = watch(page, 'GET /api/me')
  await load(page)

  const add = await during(async () => {
    await page.getByLabel('New task').fill('Correct the texts')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect(page.getByRole('link', { name: 'Correct the texts' })).toBeVisible()
  })
  // In Next.js a server action writes. The browser does not know the id of that write, so its event drops again.
  expect(add.sort()).toEqual(next ? [project, project, tasks, tasks] : [project, tasks, 'POST /api/projects/ID/tasks'])

  await page.getByRole('link', { name: 'Correct the texts' }).click()
  await expect(page.getByRole('heading', { name: 'Correct the texts' })).toBeVisible()
  await page.waitForTimeout(700)
  const comment = await during(async () => {
    await page.getByLabel('Your comment').fill('Done')
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    await expect(page.getByRole('article')).toContainText('Done')
  })
  // The server draws this page of Next.js, and draws it again.
  if (next) expect(comment).toEqual([expect.stringMatching(/^page: GET \/tasks\/ID/)])
  else expect(comment.sort()).toEqual([project, task, 'POST /api/tasks/ID/comments'])

  // It leads to the board, and does not ask for what it has deleted.
  const remove = await during(async () => {
    await page.getByRole('button', { name: 'Delete task' }).click()
    await expect(page.getByRole('link', { name: 'Draw the logo' })).toBeVisible()
  })
  expect(remove.sort()).toEqual([...(next ? [] : ['DELETE /api/tasks/ID']), project, tasks])
})

test('Next.js loads torioki only on the pages of a project', async ({ browser }) => {
  test.skip(test.info().project.name !== 'nextjs', 'the pages of the others share one bundle')
  const page = await (await browser.newContext()).newPage()
  const scripts: Promise<string>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') scripts.push(response.text())
  })
  // The header of a write is in no code but torioki's.
  const loaded = async () => (await Promise.all(scripts)).some((text) => text.includes('x-torioki-write'))
  await page.goto('/sign-up')
  await signUp(page, 'Ana')
  await page.waitForLoadState('networkidle')
  expect(scripts.length).toBeGreaterThan(0)
  expect(await loaded()).toBe(false)

  await page.getByLabel('Name').fill('Website')
  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(await loaded()).toBe(true)
  // The list has a link to the project by now, and still loads nothing of it.
  scripts.length = 0
  await page.goto('/projects')
  await expect(page.getByRole('link', { name: 'Website' })).toBeVisible()
  await page.waitForTimeout(1000)
  expect(scripts.length).toBeGreaterThan(0)
  expect(await loaded()).toBe(false)
})

test('a write of one\'s own is in every kept answer, also when the changes do not arrive', async ({ browser }) => {
  const page = await openBoard(browser)
  // The stream is asked for and never answers.
  await page.route(/\/changes$/, () => {})
  const following = page.waitForRequest(/\/changes$/)
  await page.goto(page.url())
  await following
  await filter(page, 'texts', 'Write the texts', 'Draw the logo')
  await filter(page, '', 'Draw the logo')

  await page.getByLabel('New task').fill('Correct the texts')
  await page.getByRole('button', { name: 'Add task' }).click()
  await expect(page.getByRole('link', { name: 'Correct the texts' })).toBeVisible()
  await filter(page, 'texts', 'Correct the texts', 'Draw the logo')
  await filter(page, '', 'Draw the logo')

  // This one leads to another page.
  await page.getByRole('link', { name: 'Correct the texts' }).click()
  await page.getByRole('button', { name: 'Delete task' }).click()
  await expect(page.getByRole('link', { name: 'Draw the logo' })).toBeVisible()
  await filter(page, 'texts', 'Write the texts', 'Correct the texts')
})

test('the next person on the same tab sees nothing of the one before', async ({ browser }) => {
  const page = await openBoard(browser)
  const board = page.url()
  const hers = /Ana|Website|Write the texts/
  // Her list is among the kept answers when she leaves.
  await page.getByRole('link', { name: 'Tracker' }).click()
  await expect(page.getByRole('link', { name: 'Website' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await page.getByRole('main').getByRole('link', { name: 'Sign up' }).click()
  await signUp(page, 'Ben')

  await expect(page.getByText('You have no projects yet')).toBeVisible()
  await expect(page.locator('body')).not.toContainText(hers)
  for (let i = 0; i < 3; i++) {
    await page.goBack()
    await page.waitForTimeout(300)
    await expect(page.locator('body')).not.toContainText(hers)
  }
  expect((await page.goto(board))?.status()).toBe(inBrowser() ? 200 : 404)
  await expect(page.getByRole('heading', { name: 'Not found' })).toBeVisible()
  await expect(page.locator('body')).not.toContainText(hers)
})

test('nothing on the way keeps what is for one person', async ({ browser }) => {
  const page = await openBoard(browser)
  const cacheControl = async (path: string) =>
    // Asked for as a browser does: Nuxt answers anything else with JSON where a page fails.
    (await page.request.get(path, { maxRedirects: 0, headers: { accept: 'text/html,*/*' } })).headers()['cache-control'] ?? ''
  const { pathname } = new URL(page.url())
  // A page, one that is not there, and one that leads on to another.
  for (const path of [pathname, `/projects/${crypto.randomUUID()}`, '/']) {
    // The one document of an app that is drawn in the browser has nothing of a person in it: it is asked for anew.
    expect(await cacheControl(path), path).toMatch(inBrowser() ? /no-cache/ : /private.*no-store/)
  }
  // Not `no-store`, which torioki would follow.
  for (const path of ['/api/projects', `/api${pathname}`, '/api/me']) {
    expect(await cacheControl(path), path).toBe('private, no-cache')
  }
})

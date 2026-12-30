// better-auth renews a session once a day, by whichever request comes first, and says so in a cookie. That can be a
// question of the server itself while it renders a page: the cookie has to reach the browser all the same, or a
// person who comes back every day is signed out a week after the sign-in. No browser here: each app runs in a
// process of its own, whose clock the test moves.
import { type ChildProcess, fork } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

const DAY = 24 * 60 * 60 * 1000

/** What `pnpm start` runs in each app, and a port that no other test has. */
const apps: Record<string, { port: number; file: string; args?: string[] }> = {
  nextjs: { port: 4121, file: 'next/dist/bin/next', args: ['start'] },
  sveltekit: { port: 4122, file: 'build/index.js' },
  nuxt: { port: 4123, file: '.output/server/index.mjs' },
  angular: { port: 4124, file: 'dist/tracker-angular/server/server.mjs' },
}

/** Runs before the app: a message says by how many milliseconds the clock is ahead. */
const clock = `
  let ahead = 0;
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) { args.length ? super(...args) : super(Real.now() + ahead); }
    static now() { return Real.now() + ahead; }
    // Next.js makes a class of its own from this one, and takes only what is its own.
    static UTC = Real.UTC;
    static parse = Real.parse;
  };
  process.on('message', (ms) => { ahead = ms; process.send('moved'); });
`

let server: ChildProcess
let address: string
let days = 0

test.beforeAll(async () => {
  const { name } = test.info().project
  const { port, file, args = [] } = apps[name]!
  const cwd = join(import.meta.dirname, '..', name)
  address = `http://localhost:${port}`
  server = fork(file.startsWith('next/') ? createRequire(join(cwd, 'package.json')).resolve(file) : file, args, {
    cwd,
    execArgv: ['--import', `data:text/javascript,${encodeURIComponent(clock)}`],
    stdio: 'ignore',
    env: {
      ...process.env,
      PORT: String(port),
      ORIGIN: address,
      APP_URL: address,
      BETTER_AUTH_SECRET: 'only-for-the-browser-tests-0123456789',
      DATA_DIR: mkdtempSync(join(tmpdir(), `tracker-renewal-${name}-`)),
    },
  })
  await expect
    .poll(() => fetch(`${address}/sign-in`).then((answer) => answer.status, () => 0), { timeout: 50_000 })
    .toBe(200)
})
test.afterAll(() => {
  server.kill()
})

async function twoDaysLater() {
  const moved = new Promise((resolve) => server.once('message', resolve))
  days += 2
  server.send(days * DAY)
  await moved
}

/** Signs somebody up. Gives the cookie of the session. */
async function enter(name: string) {
  const answer = await fetch(`${address}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: address },
    body: JSON.stringify({ name, email: `${name}@example.com`, password: 'correct-horse' }),
  })
  expect(answer.status).toBe(200)
  return answer.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0]!)
    .find((cookie) => cookie.includes('session_token'))!
}

/** Asked for as a browser does: Nuxt answers anything else with JSON where a page fails. */
const open = (path: string, cookie = '', headers: Record<string, string> = {}) =>
  fetch(new URL(path, address), { headers: { accept: 'text/html,*/*', cookie, ...headers }, redirect: 'manual' })

/** The answer renews this session and no other, and nothing on the way may keep it. */
function expectRenewed(answer: Response, session: string) {
  const cookies = answer.headers.getSetCookie()
  expect(new Set(cookies.map((cookie) => cookie.split(';')[0]))).toEqual(new Set([session]))
  for (const cookie of cookies) expect(cookie).toMatch(/Max-Age=604800;.*HttpOnly/i)
  expect(answer.headers.get('cache-control')).toMatch(/private.*no-store/)
}

test('a session that is renewed while a page is rendered reaches the browser', async () => {
  const session = await enter('ada')
  const created = await fetch(`${address}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: address, cookie: session },
    body: JSON.stringify({ name: 'Engine', description: '' }),
  })
  const { id } = (await created.json()) as { id: string }

  await test.step('a page, once a day', async () => {
    expect((await open(`/projects/${id}`, session)).headers.getSetCookie()).toEqual([])
    await twoDaysLater()
    const page = await open(`/projects/${id}`, session)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Engine')
    expectRenewed(page, session)
    expect((await open(`/projects/${id}`, session)).headers.getSetCookie()).toEqual([])
  })

  await test.step('a page that leads to another', async () => {
    await twoDaysLater()
    // Who is signed in has no use for the form.
    const page = await open('/sign-in', session)
    expect(page.status).toBeGreaterThanOrEqual(300)
    expect(page.status).toBeLessThan(400)
    expect(page.headers.get('location')).toMatch(/\/projects$/)
    expectRenewed(page, session)
  })

  await test.step('a page that is not there', async () => {
    await twoDaysLater()
    const page = await open('/projects/00000000-0000-4000-8000-000000000000', session)
    expect(page.status).toBe(404)
    expectRenewed(page, session)
    for (const path of ['/projects/not-an-id', '/tasks/not-an-id']) {
      expect((await open(path, session)).status, path).toBe(404)
    }
  })
})

test('a renewed session is only in the answer to its own visitor', async () => {
  const sessions = await Promise.all(['grace', 'alan', 'edsger'].map(enter))
  await twoDaysLater()
  // At the same time, with guests between them.
  const answers = await Promise.all(
    sessions.flatMap((session) => [open('/projects', session), open('/sign-in'), open('/projects')]),
  )
  answers.forEach((answer, i) => {
    if (i % 3 === 0) expectRenewed(answer, sessions[i / 3]!)
    else expect(answer.headers.getSetCookie()).toEqual([])
  })
})

test('a session that has ended is taken from the browser', async () => {
  const session = await enter('barbara')
  const left = await fetch(`${address}/api/auth/sign-out`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: address, cookie: session },
    body: '{}',
  })
  expect(left.status).toBe(200)
  const page = await open('/sign-in', session)
  expect(page.status).toBe(200)
  const cookies = page.headers.getSetCookie()
  const ended = cookies.filter((cookie) => cookie.startsWith(`${session.split('=')[0]}=;`))
  expect(ended.length).toBeGreaterThan(0)
  for (const cookie of cookies) expect(cookie).toMatch(/Max-Age=0;/i)
  expect(page.headers.get('cache-control')).toMatch(/private.*no-store/)
})

test('Next.js: what a link loads ahead leaves a session to be renewed, and a public file renews it', async () => {
  test.skip(test.info().project.name !== 'nextjs', 'the proxy of Next.js answers for these')
  const session = await enter('donald')

  await test.step('a prefetch', async () => {
    const ahead = { rsc: '1', 'next-router-prefetch': '1' }
    // Next.js sends such a request to an address with a hash of its headers.
    const { headers } = await open('/projects', session, ahead)
    await twoDaysLater()
    const answer = await open(headers.get('location')!, session, ahead)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toContain('text/x-component')
    expect(answer.headers.getSetCookie()).toEqual([])
    // Nothing was drawn for it that renewed the session, so the cookie of the renewal is still to come.
    expectRenewed(await open('/projects', session), session)
  })

  await test.step('a file that any cache may keep', async () => {
    expect((await open('/robots.txt', session)).headers.get('cache-control')).toContain('public')
    await twoDaysLater()
    const file = await open('/robots.txt', session)
    expect(file.status).toBe(200)
    expectRenewed(file, session)
    const next = await open('/robots.txt', session)
    expect(next.headers.getSetCookie()).toEqual([])
    expect(next.headers.get('cache-control')).toContain('public')
  })
})

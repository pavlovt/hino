// The whole API as a browser uses it: the typed client, better-auth's own routes and a cookie.
import { memoryDatabase } from 'hinojs/drizzle'
import { memoryStorage, storage } from 'hinojs/storage'
import { createTestApp } from 'hinojs/testing'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { options } from '../src/app.js'
import { ClientError, trackerClient } from '../src/client.js'
import { Env } from '../src/config.js'
import { Database } from '../src/database.js'

const url = 'http://localhost:3000'
let app: Awaited<ReturnType<typeof createTestApp>>

beforeAll(async () => {
  app = await createTestApp({
    ...options,
    providers: [],
    plugins: [...options.plugins, storage({ adapter: memoryStorage() })],
    overrides: [
      await memoryDatabase(Database, { migrations: 'migrations' }),
      { provide: Env, useValue: { BETTER_AUTH_SECRET: 'for-tests-only-0123456789abcdefgh', APP_URL: url } },
    ],
  })
})
afterAll(() => app.close())

/** Signs somebody up and returns a client that sends their cookie. */
async function signUp(name: string) {
  const response = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url },
    body: JSON.stringify({ name, email: `${name.toLowerCase()}@example.com`, password: 'correct horse battery' }),
  })
  expect(response.status).toBe(200)
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  return as(cookie)
}
const as = (cookie = '') =>
  trackerClient({ baseUrl: url, headers: { cookie, origin: url }, fetch: async (input, init) => app.request(input, init) })

const status = (promise: Promise<unknown>) =>
  promise.then(
    () => 'no error',
    (error: unknown) => (error instanceof ClientError ? error.status : error),
  )

test('a stranger sees nothing, and is told so by status', async () => {
  expect(await as().account.me()).toEqual({ user: null })
  expect(await status(as().projects.list())).toBe(401)
})

test('a project is there for its members and for nobody else', async () => {
  const [ana, ben, eve] = [await signUp('Ana'), await signUp('Ben'), await signUp('Eve')]
  const { id } = await ana.projects.create({ body: { name: 'Website' } })
  expect(await ana.projects.list()).toMatchObject([{ id, name: 'Website', open: 0, done: 0 }])
  expect(await ben.projects.list()).toEqual([])
  expect(await status(ben.projects.get({ params: { id } }))).toBe(404)

  await ana.projects.invite({ params: { id }, body: { email: 'BEN@example.com' } })
  const project = await ben.projects.get({ params: { id } })
  expect(project.role).toBe('member')
  expect(project.members.map(({ name, role }) => [name, role]).sort()).toEqual([
    ['Ana', 'owner'],
    ['Ben', 'member'],
  ])
  expect(await status(ana.projects.invite({ params: { id }, body: { email: 'ben@example.com' } }))).toBe(409)
  expect(await status(ana.projects.invite({ params: { id }, body: { email: 'no@example.com' } }))).toBe(404)

  // A member works in it, and does not manage it.
  expect(await status(ben.projects.update({ params: { id }, body: { name: 'Mine' } }))).toBe(403)
  expect(await status(ben.projects.remove({ params: { id } }))).toBe(403)

  const task = await ben.projectTasks.create({ params: { projectId: id }, body: { title: 'Write the text' } })
  const file = new File(['hello'], 'plan.txt')
  await ben.attachments.add({ params: { taskId: task.id }, body: { file } })
  const [attachment] = (await ana.tasks.get({ params: { id: task.id } })).attachments
  for (const call of [
    () => eve.tasks.get({ params: { id: task.id } }),
    () => eve.tasks.comment({ params: { id: task.id }, body: { text: 'Hi' } }),
    () => eve.tasks.remove({ params: { id: task.id } }),
    () => eve.attachments.get({ params: { id: attachment!.id } }),
    () => eve.attachments.remove({ params: { id: attachment!.id } }),
    () => eve.projectTasks.list({ params: { projectId: id } }),
  ]) {
    expect(await status(call())).toBe(404)
  }

  const { user } = await ben.account.me()
  await ben.projects.dismiss({ params: { id, userId: user!.id } })
  expect(await status(ben.tasks.get({ params: { id: task.id } }))).toBe(404)
  await ana.projects.remove({ params: { id } })
  expect(await ana.projects.list()).toEqual([])
})

test('a task is changed, searched and discussed', async () => {
  const dan = await signUp('Dan')
  const { user } = await dan.account.me()
  const { id: projectId } = await dan.projects.create({ body: { name: 'Garden' } })
  const params = { projectId }
  const { id } = await dan.projectTasks.create({ params, body: { title: 'Plant 50% of the bulbs' } })
  await dan.projectTasks.create({ params, body: { title: 'Buy 50 pots' } })

  expect(await status(dan.projectTasks.create({ params, body: { title: ' ' } }))).toBe(400)
  expect(await status(dan.projectTasks.create({ params, body: { title: 'x', assigneeId: 'nobody' } }))).toBe(400)

  await dan.tasks.update({
    params: { id },
    body: { version: 0, status: 'done', assigneeId: user!.id, dueOn: '2027-03-01' },
  })
  // The second change was made from the page as it was before the first.
  expect(await status(dan.tasks.update({ params: { id }, body: { version: 0, title: 'Late' } }))).toBe(409)

  await dan.tasks.comment({ params: { id }, body: { text: 'Done before the frost' } })
  expect(await dan.tasks.get({ params: { id } })).toMatchObject({
    status: 'done',
    dueOn: '2027-03-01',
    version: 1,
    assignee: { name: 'Dan' },
    comments: [{ text: 'Done before the frost', author: { name: 'Dan' } }],
  })

  const found = await dan.projectTasks.list({ params, query: { search: '50%' } })
  expect(found.map(({ title }) => title)).toEqual(['Plant 50% of the bulbs'])
  expect(await dan.projectTasks.list({ params, query: { assignee: user!.id } })).toHaveLength(1)
  expect(await dan.projects.list()).toMatchObject([{ open: 1, done: 1 }])
})

test('a file comes back as it was, to be saved and never shown', async () => {
  const fay = await signUp('Fay')
  const { id: projectId } = await fay.projects.create({ body: { name: 'Files' } })
  const { id } = await fay.projectTasks.create({ params: { projectId }, body: { title: 'Attach' } })
  const file = new File(['<script>alert(1)</script>'], 'päge.html', { type: 'text/html' })
  await fay.attachments.add({ params: { taskId: id }, body: { file } })

  const [attachment] = (await fay.tasks.get({ params: { id } })).attachments
  expect(attachment).toMatchObject({ name: 'päge.html', size: 25 })
  await fay.attachments.remove({ params: { id: attachment!.id } })
  expect((await fay.tasks.get({ params: { id } })).attachments).toEqual([])
})

test('a page that is open hears what others do', async () => {
  const gus = await signUp('Gus')
  const { id: projectId } = await gus.projects.create({ body: { name: 'Live' } })
  const stop = new AbortController()
  const changes = await gus.live.follow({ params: { projectId } }, { signal: stop.signal })
  // The id that a client with a cache gives its write, to know the event of it again.
  const write = { headers: { 'x-torioki-write': 'a'.repeat(100) } }
  const { id } = await gus.projectTasks.create({ params: { projectId }, body: { title: 'Ring' } }, write)
  await gus.tasks.comment({ params: { id }, body: { text: 'Rang' } })
  const heard: unknown[] = []
  for await (const change of changes) if (heard.push(change) === 2) break
  const { user } = await gus.account.me()
  expect(heard).toEqual([
    { kind: 'task', taskId: id, by: user!.id, write: 'a'.repeat(64) },
    { kind: 'comment', taskId: id, by: user!.id },
  ])
  stop.abort()
  expect(await status(as().live.follow({ params: { projectId } }))).toBe(401)
})

test('no cache that others share may keep an answer, one of better-auth included', async () => {
  const kept = async (path: string) => (await app.request(path)).headers.get('cache-control')
  for (const path of ['/api/me', '/api/projects', '/api/nothing-here']) {
    expect(await kept(path), path).toBe('private, no-cache')
  }
  // better-auth says `no-store` of its own, which is stricter and stays.
  expect(await kept('/api/auth/get-session')).toBe('no-store')
})

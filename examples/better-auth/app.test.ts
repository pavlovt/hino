import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import type { App } from 'hinojs'
import { signedInAs } from 'hinojs/auth'
import { memoryDatabase } from 'hinojs/drizzle'
import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { options } from './app.js'
import { Env } from './config.js'
import { Database } from './database.js'
import { session, user } from './schema.js'

// The real better-auth, on PostgreSQL in memory (PGlite) with the committed migrations
// applied. So a test signs up and signs in as a client does, and needs no server.
const url = 'http://localhost:3000'
const env = {
  DATABASE_URL: 'postgres://localhost/unused',
  BETTER_AUTH_SECRET: 'a-secret-for-tests-only-0123456789abcdef',
  BETTER_AUTH_URL: url,
}
const migrations = fileURLToPath(new URL('./migrations', import.meta.url))
const testApp = async () =>
  createTestApp({
    ...options,
    overrides: [await memoryDatabase(Database, { migrations }), { provide: Env, useValue: env }],
  })

// better-auth refuses a POST from another origin, so a request names the application's own.
const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: url, ...headers },
  body: JSON.stringify(body),
})
const password = 'correct horse battery'

/** Signs a user up through better-auth's route. Returns the headers a client would send next. */
async function signUp(app: App, name: string) {
  const response = await app.request(
    '/api/auth/sign-up/email',
    post({ name, email: `${name}@example.com`, password }),
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as { user: { id: string } }
  return {
    id: body.user.id,
    cookie: { cookie: cookiesOf(response) },
    bearer: { authorization: `Bearer ${response.headers.get('set-auth-token')}` },
  }
}
const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')

test('sign-up, sign-in and sign-out are better-auth routes, and a session opens a guarded route', async () => {
  const app = await testApp()

  const none = await app.request('/me')
  expect(none.status).toBe(401)
  expect(await none.json()).toMatchObject({ title: 'Unauthorized', detail: 'Sign in first' })

  const ana = await signUp(app, 'ana')
  const me = await app.request('/me', { headers: ana.cookie })
  // The response schema lets these five fields out, and nothing else of the user.
  expect(await me.json()).toEqual({
    id: ana.id,
    email: 'ana@example.com',
    name: 'ana',
    role: 'user',
    banned: false,
  })

  // better-auth answers for its own routes, in its own format.
  const wrong = await app.request(
    '/api/auth/sign-in/email',
    post({ email: 'ana@example.com', password: 'not this one' }),
  )
  expect(wrong.status).toBe(401)
  expect(await wrong.json()).toMatchObject({ code: 'INVALID_EMAIL_OR_PASSWORD' })

  const signIn = await app.request('/api/auth/sign-in/email', post({ email: 'ana@example.com', password }))
  const again = { cookie: cookiesOf(signIn) }
  expect((await app.request('/me', { headers: again })).status).toBe(200)

  expect((await app.request('/api/auth/sign-out', post({}, again))).status).toBe(200)
  expect((await app.request('/me', { headers: again })).status).toBe(401)
  await app.close()
})

test('a public route runs no guard and asks for the session itself', async () => {
  const app = await testApp()
  const ana = await signUp(app, 'ana')

  expect(await (await app.request('/status')).json()).toEqual({ signedIn: false })
  expect(await (await app.request('/status', { headers: ana.cookie })).json()).toEqual({
    signedIn: true,
    name: 'ana',
  })
  await app.close()
})

test('a client without cookies sends the token in Authorization', async () => {
  const app = await testApp()
  const ana = await signUp(app, 'ana')

  const me = await app.request('/me', { headers: ana.bearer })
  expect(await me.json()).toMatchObject({ email: 'ana@example.com' })
  expect((await app.request('/me', { headers: { authorization: 'Bearer made-up' } })).status).toBe(401)
  await app.close()
})

test('notes belong to the user of the session', async () => {
  const app = await testApp()
  const ana = await signUp(app, 'ana')
  const bo = await signUp(app, 'bo')

  const created = await app.request('/notes', post({ text: 'Buy milk' }, ana.cookie))
  expect(created.status).toBe(201)
  expect(await created.json()).toMatchObject({ id: 1, text: 'Buy milk' })
  await app.request('/notes', post({ text: 'Call Bo' }, ana.cookie))

  const mine = (await (await app.request('/notes', { headers: ana.cookie })).json()) as { text: string }[]
  expect(mine.map((note) => note.text)).toEqual(['Call Bo', 'Buy milk'])
  expect(JSON.stringify(mine)).not.toContain('userId')

  // Bo sees nothing of Ana's and cannot delete it; to Bo the note does not exist.
  expect(await (await app.request('/notes', { headers: bo.cookie })).json()).toEqual([])
  expect((await app.request('/notes/1', { method: 'DELETE', headers: bo.cookie })).status).toBe(404)
  expect((await app.request('/notes/1', { method: 'DELETE', headers: ana.cookie })).status).toBe(204)
  expect((await app.request('/notes', post({ text: 7 }, ana.cookie))).status).toBe(400)
  await app.close()
})

test('@Roles reads the role that better-auth keeps, and an admin can ban a user', async () => {
  const app = await testApp()
  const ana = await signUp(app, 'ana')
  const bo = await signUp(app, 'bo')
  await app.request('/notes', post({ text: 'Buy milk' }, bo.cookie))

  // A new user is a member: signed in, and not allowed.
  expect((await app.request('/admin/users', { headers: ana.cookie })).status).toBe(403)
  expect((await app.request('/admin/users')).status).toBe(401)

  // The first admin is made in the database. After that, an admin makes the others.
  await app.get(Database).db.update(user).set({ role: 'admin' }).where(eq(user.id, ana.id))

  const users = await app.request('/admin/users', { headers: ana.cookie })
  expect(await users.json()).toEqual([
    { id: ana.id, email: 'ana@example.com', name: 'ana', role: 'admin', banned: false, notes: 0 },
    { id: bo.id, email: 'bo@example.com', name: 'bo', role: 'user', banned: false, notes: 1 },
  ])

  // A ban ends the user's sessions: Bo's cookie is worth nothing from here on.
  expect((await app.request(`/admin/users/${bo.id}/ban`, post({}, ana.cookie))).status).toBe(204)
  expect((await app.request('/me', { headers: bo.cookie })).status).toBe(401)

  // What better-auth refuses inside a handler is a problem document, with its code.
  const unknown = await app.request('/admin/users/nobody/ban', post({}, ana.cookie))
  expect(unknown.status).toBe(404)
  expect(unknown.headers.get('content-type')).toContain('application/problem+json')
  expect(await unknown.json()).toMatchObject({ title: 'Not Found', code: 'USER_NOT_FOUND' })
  await app.close()
})

test('a session that better-auth extends sends its new cookie with the response', async () => {
  const app = await testApp()
  const ana = await signUp(app, 'ana')

  const fresh = await app.request('/me', { headers: ana.cookie })
  expect(fresh.headers.getSetCookie()).toEqual([])

  // A session lasts a week and is extended once a day. One that ends in an hour is due.
  const soon = new Date(Date.now() + 60 * 60 * 1000)
  await app.get(Database).db.update(session).set({ expiresAt: soon }).where(eq(session.userId, ana.id))

  const extended = await app.request('/me', { headers: ana.cookie })
  expect(extended.status).toBe(200)
  expect(extended.headers.getSetCookie().join()).toMatch(/better-auth\.session_token=.+Max-Age=604800/)
  await app.close()
})

test("better-auth's routes get a body limit, which it does not have itself", async () => {
  const app = await testApp()
  const large = await app.request(
    '/api/auth/sign-in/email',
    post({ email: 'ana@example.com', password: 'x'.repeat(200_000) }),
  )
  expect(large.status).toBe(413)
  await app.close()
})

test('without the secret the boot stops', async () => {
  vi.stubEnv('BETTER_AUTH_SECRET', undefined)
  await expect(createTestApp(options)).rejects.toThrow(/BETTER_AUTH_SECRET/)
  vi.unstubAllEnvs()
})

// A test that is not about sign-in puts a session in the place of the read. The fields are
// the ones the routes use; better-auth is not asked.
test('signedInAs() is a session without a sign-up', async () => {
  const eve = { user: { id: 'eve', email: 'eve@example.com', name: 'eve', role: 'user', banned: false } }
  const app = await createTestApp({
    ...options,
    overrides: [
      await memoryDatabase(Database, { migrations }),
      { provide: Env, useValue: env },
      signedInAs(eve),
    ],
  })

  expect(await (await app.request('/me')).json()).toEqual(eve.user)
  expect(await (await app.request('/notes')).json()).toEqual([])
  expect((await app.request('/admin/users')).status).toBe(403)
  await app.close()
})

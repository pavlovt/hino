// Who may see and do what, over all the ways in. The tests of one domain are in its folder.
import { parseConfig } from 'hinojs'
import { runCommand } from 'hinojs/tasks'
import { connect } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { permits, type User } from './access.js'
import { commands } from './commands.js'
import { environment } from './config.js'
import { testHelpdesk } from './testing.js'

test('from the sign-in to an answer, with forms alone', async () => {
  const desk = await testHelpdesk()
  const password = await runCommand(desk.app, commands['add-user'], ['ada@example.com', 'Ada'])
  const signedOut = await desk.page('/', {})
  expect(signedOut.status).toBe(401)
  expect(signedOut.html).toContain('action="/sign-in"')

  const wrong = await desk.form('/sign-in', {}, { email: 'ada@example.com', password: 'wrong' })
  expect(wrong.status).toBe(401)
  expect(await wrong.text()).toContain('Wrong email or password')
  const right = await desk.form('/sign-in', {}, { email: 'Ada@Example.com', password })
  expect([right.status, right.headers.get('location')]).toEqual([303, '/'])
  const cookie = right.headers.get('set-cookie')!
  expect(cookie).toMatch(/HttpOnly/)
  const ada = { cookie: cookie.split(';')[0]! }

  const opened = await desk.form('/tickets', ada, {
    subject: 'Help <b>me</b>',
    text: '<script>alert(1)</script>',
  })
  expect(opened.status).toBe(303)
  const page = await desk.page(opened.headers.get('location')!, ada)
  expect(page.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  expect(page.html).not.toContain('<script>alert')
  expect(page.html).not.toContain('<b>me')
  expect(page.headers.get('content-security-policy')).toContain("default-src 'self'")
  expect(page.headers.get('cache-control')).toBe('no-store')

  expect((await desk.form('/sign-out', ada)).status).toBe(303)
  expect((await desk.page('/', ada)).status).toBe(401)
  await desk.app.close()
})

test('no route with an :id gives a ticket to a stranger', async () => {
  const desk = await testHelpdesk()
  const [ada, stranger] = [await desk.person(), await desk.person()]
  const { id } = await desk.ticket(ada.id)

  // A new route is in this list by itself. A body has to be valid here, for a 400 would say nothing.
  const routes = desk.app.routes().filter((route) => route.path.includes(':id') && !route.public)
  expect(routes).toHaveLength(8)
  const url = (path: string) => path.replace(':id', String(id)).replace(':file', crypto.randomUUID())
  for (const { method, path, kind } of routes) {
    const name = `${method} ${path}`
    if (kind === 'socket') {
      await expect(connect(desk.app, url(path), { headers: stranger.browser }), name).rejects.toMatchObject({
        status: 404,
      })
      await expect(connect(desk.app, url(path)), name).rejects.toMatchObject({ status: 401 })
      continue
    }
    const status = async (who: object) =>
      (
        await desk.app.request(url(path), {
          method,
          headers: { ...who, origin: 'http://localhost:3000', 'content-type': 'application/json' },
          ...(method === 'POST' && { body: JSON.stringify({ text: 'Mine now' }) }),
        })
      ).status
    expect(await status(stranger.browser), `${name} with a cookie`).toBe(404)
    expect(await status(stranger.agent), `${name} with a token`).toBe(404)
    expect(await status({}), `${name} signed out`).toBe(401)
  }
  expect((await desk.page('/', stranger.browser)).html).not.toContain('It does not print')
  expect((await desk.page(`/tickets/${id}`, ada.browser)).html).not.toContain('Mine now')
  // The staff has the tickets of everybody.
  const staff = await desk.person({ role: 'staff' })
  expect((await desk.page('/', staff.browser)).html).toContain('It does not print')
  await desk.app.close()
})

test('a form from a page of another site is refused, also without its origin', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person()
  const { id } = await desk.ticket(ada.id)
  const evil = await desk.form(`/tickets/${id}/close`, { ...ada.browser, origin: 'https://evil.example' })
  expect(evil.status).toBe(403)
  const silent = await desk.app.request(`/tickets/${id}/close`, { method: 'POST', headers: ada.browser })
  expect(silent.status).toBe(403)
  const socket = connect(desk.app, `/tickets/${id}/live`, {
    headers: { ...ada.browser, origin: 'https://evil.example' },
  })
  await expect(socket).rejects.toMatchObject({ status: 403 })
  expect((await desk.page(`/tickets/${id}`, ada.browser)).html).toContain('data-status="open"')
  await desk.app.close()
})

test('every page speaks the language of the browser', async () => {
  const desk = await testHelpdesk()
  const ada = await desk.person()
  const { id } = await desk.ticket(ada.id)
  const german = { ...ada.browser, 'accept-language': 'de' }
  expect((await desk.page('/', german)).html).toContain('Offene Anfragen')
  expect((await desk.page(`/tickets/${id}`, german)).html).toContain(`Anfrage ${id}: It does not print`)
  expect((await desk.page('/nothing', german)).html).toContain('Nicht gefunden')
  const wrong = await desk.form('/tickets', german, { subject: ' ', text: 'x' })
  expect(wrong.status).toBe(400)
  expect(await wrong.text()).toContain('Zu klein')
  await desk.app.close()
})

test('production does not start without what it needs', () => {
  const start = (env: Record<string, string>) => () => parseConfig(environment, { source: () => env })
  expect(start({ NODE_ENV: 'production' })).toThrow(/PUBLIC_URL[\s\S]*REDIS_URL/)
  expect(start({ NODE_ENV: 'production', PUBLIC_URL: 'http://desk.example' })).toThrow(/https/)
  const all = {
    NODE_ENV: 'production',
    PUBLIC_URL: 'https://desk.example',
    DATABASE_URL: 'postgres://db/desk',
    REDIS_URL: 'redis://redis',
    FILES_DIR: '/files',
  }
  // How many proxies there are has to be said, and "none" is an answer.
  expect(start(all)).toThrow(/TRUST_PROXY/)
  expect(start({ ...all, TRUST_PROXY: '0' })().TRUST_PROXY).toBe(0)
})

test('what a customer may do is a list, and nothing else', () => {
  const may = (role: User['role'], need: object) =>
    permits({ id: 'ada', name: 'Ada', role, sessionId: 's', kind: 'browser' })(
      need as Parameters<ReturnType<typeof permits>>[0],
    )
  const mine = { userId: 'ada' }
  for (const action of ['open', 'read', 'comment', 'close']) {
    expect(may('customer', { resource: 'ticket', action, subject: mine })).toBe(true)
    expect(may('customer', { resource: 'ticket', action, subject: { userId: 'bob' } })).toBe(false)
  }
  expect(may('customer', { resource: 'feed', action: 'watch' })).toBe(false)
  // What somebody adds, and forgets here, does not compile. If it runs all the same, it is no `true`.
  for (const role of ['customer', 'staff'] as const) {
    expect(may(role, { resource: 'ticket', action: 'assign', subject: mine })).not.toBe(true)
    expect(may(role, { resource: 'report', action: 'read' })).not.toBe(true)
  }
})

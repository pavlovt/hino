import { Controller, Get } from 'hinojs'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { AccountController, Audited, AuditLog, audit, Notifier, options } from './app.js'

test('the plugin records the decorated method, tells the application, and brings its own routes', async () => {
  const app = await createTestApp(options)

  const closed = await app.request('/accounts/7/close')
  expect(await closed.json()).toEqual({ closed: '7' })
  // The plugin's middleware ran for the request.
  expect(closed.headers.get('x-audit-count')).toBe('1')
  await app.request('/accounts/8/close')

  // The plugin's controller is part of the app.
  expect(await (await app.request('/audit')).json()).toEqual({
    entries: ['account.closed', 'account.closed'],
    watched: ['AccountController.close', 'AccountController.addNote'],
  })
  expect(app.routes().map((route) => route.path)).toContain('/audit/:index')
  // The application heard the plugin's event.
  expect(app.get(Notifier).messages).toEqual(['#1 account.closed', '#2 account.closed'])

  // The plugin's error mapper: its own error is a 404, not a 500.
  const missing = await app.request('/audit/9')
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ detail: 'No audit entry 9' })

  // After close, the plugin has undone what it did.
  await app.close()
  await app.request('/accounts/9/close')
  expect(app.get(AuditLog).entries).toHaveLength(2)
})

test('the plugin sees the validated input of its routes, and of no request that is refused', async () => {
  const app = await createTestApp(options)
  const note = (text: unknown) =>
    app.request('/accounts/7/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    })
  expect((await note(' called ')).status).toBe(201)
  expect((await note(5)).status).toBe(400)
  expect(app.get(AuditLog).inputs).toEqual([
    { action: 'account.noted', params: { id: '7' }, body: { text: 'called' } },
  ])
  await app.close()
})

test('the plugin works without events(): nothing is emitted, everything else is the same', async () => {
  const app = await createTestApp({
    controllers: [AccountController],
    providers: [Notifier],
    plugins: [audit()],
  })
  await app.request('/accounts/7/close')
  expect(app.get(AuditLog).entries).toEqual(['account.closed'])
  expect(app.get(Notifier).messages).toEqual([])
})

test('a controller that is @Audited does not start without the plugin', async () => {
  @Controller('x')
  class Forgotten {
    @Audited('x.read')
    @Get()
    read() {
      return {}
    }
  }
  await expect(createTestApp({ controllers: [Forgotten] })).rejects.toThrow(/audit\(\)/)
})

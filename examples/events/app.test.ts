import { EventBus } from 'hinojs/events'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options, Statistics, UserCreated, WelcomeMailer } from './app.js'

const create = (email: string) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email }),
})

test('every listener runs before the request is answered', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/users', create('ada@example.com'))
  expect(await response.json()).toEqual({ id: 1, email: 'ada@example.com' })
  expect(app.get(WelcomeMailer).sent).toEqual(['ada@example.com'])
  expect(app.get(Statistics).users).toBe(1)
})

test('a listener that throws does not break the others or the emitter', async () => {
  const app = await createTestApp(options)
  await app.request('/users', create('ada@example.com'))

  const second = await app.request('/users', create('bob@example.com'))
  expect(second.status).toBe(201)
  expect(app.get(WelcomeMailer).sent).toEqual(['ada@example.com', 'bob@example.com'])
})

test('a test can emit an event itself, or listen for one', async () => {
  const app = await createTestApp(options)
  const seen: number[] = []
  const off = app.get(EventBus).on(UserCreated, (user) => void seen.push(user.id))

  await app.get(EventBus).emit(UserCreated, { id: 42, email: 'eve@example.com' })
  off()
  expect(seen).toEqual([42])
  expect(app.get(WelcomeMailer).sent).toEqual(['eve@example.com'])
})

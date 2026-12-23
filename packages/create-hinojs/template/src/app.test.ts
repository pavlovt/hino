import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { options } from './app.js'
import { GreetingService } from './greeting.service.js'

test('GET /hello/:name greets by name', async () => {
  // The whole app, without a server: app.request() calls a route.
  const app = await createTestApp(options)

  const response = await app.request('/hello/Ada')

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ message: 'Hello, Ada' })
})

test('a name that is too long is refused', async () => {
  const app = await createTestApp(options)

  const response = await app.request(`/hello/${'a'.repeat(51)}`)

  expect(response.status).toBe(400)
})

test('a service can be replaced in a test', async () => {
  const app = await createTestApp({
    ...options,
    overrides: [{ provide: GreetingService, useValue: { greet: () => ({ message: 'Hi' }) } }],
  })

  expect(await (await app.request('/hello/Ada')).json()).toEqual({ message: 'Hi' })
})

import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { CHANNELS, Clock, Greeter, History, Mailer, NOTIFIER, options, STARTED_AT } from './app.js'

test('providers are wired at boot and a request gets its own instances', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/greetings/Ada', { headers: { 'accept-language': 'bg' } })
  expect(await response.json()).toEqual({
    message: `smtp to Ada: Hello, Ada. Sent since ${new Date().getFullYear()}`,
    language: 'bg',
    channels: ['email', 'sms via hello'],
  })

  // app.get() returns a singleton; an alias is the same instance.
  expect(app.get(NOTIFIER)).toBe(app.get(Mailer))
  expect(app.get(STARTED_AT)).toBeInstanceOf(Date)
  // app.getAll() returns a list, in the order of `providers`.
  expect(app.getAll(CHANNELS)).toEqual(['email', 'sms via hello'])
  // History reached Greeter through its lazy getter.
  expect(app.get(History).last()).toBe(`Hello, Ada. Sent since ${new Date().getFullYear()}`)
})

test('a test replaces any provider: a class, an abstract class or a token', async () => {
  const sent: string[] = []
  const app = await createTestApp({
    ...options,
    overrides: [
      { provide: Mailer, useValue: { send: (to: string, text: string) => `${sent.push(to)}: ${text}` } },
      { provide: Clock, useValue: { now: () => new Date('2001-01-01') } },
    ],
  })

  expect(app.get(Greeter).greet('Ada')).toBe('1: Hello, Ada. Sent since 2001')
  expect(sent).toEqual(['Ada'])
})

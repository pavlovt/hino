import type { Provider } from 'hino'
import { createTestApp } from 'hino/testing'
import { expect, test } from 'vitest'
import { Env, InviteService, Mailer, NOW, options } from './app.js'

// One fake for each thing the app must not really do. `overrides` win over every provider.
function fakes() {
  const sent: Array<{ from: string; to: string }> = []
  const overrides: Provider[] = [
    { provide: Mailer, useValue: { send: async (from: string, to: string) => void sent.push({ from, to }) } },
    { provide: NOW, useValue: () => new Date('2030-01-01T00:00:00Z') },
    { provide: Env, useValue: { INVITE_FROM: 'team@example.com' } },
  ]
  return { sent, overrides }
}

// 1. Through HTTP: the route, its validation and the services behind it. No server, no port.
test('POST /invites sends an invitation', async () => {
  const { sent, overrides } = fakes()
  const app = await createTestApp({ ...options, overrides })

  const response = await app.request('/invites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ada@example.com' }),
  })

  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ email: 'ada@example.com', expires: '2030-01-02T00:00:00.000Z' })
  expect(sent).toEqual([{ from: 'team@example.com', to: 'ada@example.com' }])
  await app.close()
})

test('POST /invites refuses a body that is not an email', async () => {
  const { sent, overrides } = fakes()
  const app = await createTestApp({ ...options, overrides })

  const response = await app.request('/invites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'not an email' }),
  })

  expect(response.status).toBe(400)
  expect(sent).toEqual([])
})

// 2. One service, without HTTP: an app with only that provider, and app.get() to reach it.
test('InviteService sets the expiry one day ahead', async () => {
  const { overrides } = fakes()
  const app = await createTestApp({ providers: [InviteService], overrides })

  const invitation = await app.get(InviteService).invite('bob@example.com')
  expect(invitation.expires).toBe('2030-01-02T00:00:00.000Z')
})

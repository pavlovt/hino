import { totp } from 'brace-auth'
import { createTestApp } from 'hinojs/testing'
import { describe, expect, test } from 'vitest'

// Node 22.12 has `node:sqlite` only with a flag: the test is skipped there.
const sqlite = await import('node:sqlite').catch(() => undefined)

const password = 'correct horse battery staple'
const credentials = { email: 'ada@example.com', password }

/** What an authenticator app shows: the code of the 30 seconds that now is. */
function codeFor(secret: string) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...secret].map((letter) => letters.indexOf(letter).toString(2).padStart(5, '0')).join('')
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2))
  return totp(Buffer.from(bytes), Math.floor(Date.now() / 30_000))
}

const send = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

describe.skipIf(!sqlite)('brace-auth', () => {
  /** An app with its own empty database, and the first user signed in. */
  async function signedIn(settings?: { twoFactorRequired: boolean }) {
    const { options } = await import('./app.js')
    const app = await createTestApp(options(settings))
    await app.request('/auth/setup', send(credentials))
    const login = await app.request('/auth/login', send(credentials))
    const { token, user } = (await login.json()) as { token: string; user: { id: string } }
    return { app, user, bearer: { authorization: `Bearer ${token}` } }
  }

  test('a session signs in, and a wrong password does not', async () => {
    const { app, bearer, user } = await signedIn()
    const me = await app.request('/account', { headers: bearer })
    expect(await me.json()).toEqual({ email: 'ada@example.com', via: 'session' })
    expect((await app.request('/account')).status).toBe(401)

    const wrong = await app.request('/auth/login', send({ ...credentials, password: 'no' }))
    expect(wrong.status).toBe(401)
    expect(wrong.headers.get('content-type')).toContain('application/problem+json')

    // The first user is the admin.
    const admin = await app.request(`/account/users/${user.id}/two-factor`, { headers: bearer })
    expect(await admin.json()).toEqual({ setUpNeeded: false })
    expect((await app.request('/account/status')).status).toBe(200)
  })

  test('an API key signs in as the user who made it', async () => {
    const { app, bearer } = await signedIn()
    const made = await app.request('/auth/api-keys', send({ name: 'nightly report', password }, bearer))
    const { key } = (await made.json()) as { key: string }

    const me = await app.request('/account', { headers: { 'x-api-key': key } })
    expect(await me.json()).toEqual({ email: 'ada@example.com', via: 'nightly report' })
    expect((await app.request('/account', { headers: { 'x-api-key': 'no' } })).status).toBe(401)
  })

  test('where two factors are required, a user sets one up first', async () => {
    const { app, bearer } = await signedIn({ twoFactorRequired: true })
    expect((await app.request('/account', { headers: bearer })).status).toBe(403)

    const setup = await app.request('/auth/two-factor/setup', send({ password }, bearer))
    const { secret } = (await setup.json()) as { secret: string }
    const code = codeFor(secret)
    const enabled = await app.request('/auth/two-factor/enable', send({ code, password }, bearer))
    expect(enabled.status).toBe(200)
    expect((await app.request('/account', { headers: bearer })).status).toBe(200)
  })
})

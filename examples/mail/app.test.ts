import { MailError, memoryMail } from 'hinojs/mail'
import { createTestApp } from 'hinojs/testing'
import { expect, it, vi } from 'vitest'
import { options } from './app.js'

it('sends a welcome mail from the queue', async () => {
  const transport = memoryMail()
  const app = await createTestApp(options(transport))
  const response = await app.request('/accounts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ann@example.com' }),
  })
  expect(response.status).toBe(201)
  await vi.waitFor(() => expect(transport.sent).toHaveLength(1), { timeout: 15_000 })
  expect(transport.sent[0]).toMatchObject({ to: [{ address: 'ann@example.com' }], subject: 'Welcome' })
  await app.close()
})

it('says whether trying again can help when the server does not take a mail', async () => {
  let permanent = true
  const app = await createTestApp(
    options({
      send: async () => {
        throw new MailError('EENVELOPE', 550, permanent)
      },
    }),
  )
  const confirm = () =>
    app.request('/accounts/confirmation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ann@example.com' }),
    })
  expect((await confirm()).status).toBe(422)
  permanent = false
  expect((await confirm()).status).toBe(503)
  await app.close()
})

it('lets one address send only so many mails', async () => {
  const app = await createTestApp(options(memoryMail()))
  const signUp = () =>
    app.request('/accounts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ann@example.com' }),
    })
  for (let i = 0; i < 5; i++) expect((await signUp()).status).toBe(201)
  expect((await signUp()).status).toBe(429)
  await app.close()
})

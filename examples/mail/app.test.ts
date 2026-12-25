import { memoryMail } from 'hinojs/mail'
import { expect, it, vi } from 'vitest'
import { build } from './app.js'

it('sends a welcome mail from the queue', async () => {
  const transport = memoryMail()
  const app = await build(transport)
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

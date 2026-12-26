import { createTestApp } from 'hinojs/testing'
import { expect, test, vi } from 'vitest'
import { AuditLog, options } from './app.js'

const upload = (text: string) => ({
  method: 'POST',
  headers: { 'content-length': String(text.length), 'x-request-id': 'request-1' },
  body: text,
})

test('app, controller and route middleware all run', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/uploads', upload('hello'))
  expect(await response.json()).toEqual({ bytes: 5 })
  expect(response.headers.get('x-request-id')).toBe('request-1') // requestId(), on the app
  expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN') // secureHeaders(), on the app
  expect(app.get(AuditLog).lines).toEqual(['POST /uploads 201 request-1']) // Audit, on the route

  const list = await app.request('/uploads')
  expect(list.headers.get('etag')).toBeTruthy() // etag(), on the controller

  const preflight = await app.request('/uploads', {
    method: 'OPTIONS',
    headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST' },
  })
  expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.example.com')

  // App middleware also runs when no route matches.
  expect((await app.request('/nowhere')).headers.get('x-frame-options')).toBe('SAMEORIGIN')
})

test('a body over the limit is a 413 problem document', async () => {
  const app = await createTestApp(options)

  const response = await app.request('/uploads', upload('x'.repeat(2000)))
  expect(response.status).toBe(413)
  expect(response.headers.get('content-type')).toBe('application/problem+json')
  expect(await response.json()).toMatchObject({ detail: 'The request body may be 1024 bytes at most' })
})

test('a field on the list is not written to the log', async () => {
  const write = vi.spyOn(console, 'log').mockImplementation(() => {})
  const app = await createTestApp(options)
  await app.request('/uploads', { method: 'POST', body: 'x', headers: { 'x-user-email': 'ada@example.com' } })
  const written = write.mock.calls.map(([line]) => String(line)).join('')
  write.mockRestore()
  expect(written).toContain('[redacted]')
  expect(written).not.toContain('ada@example.com')
})

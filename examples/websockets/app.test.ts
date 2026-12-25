import { signedInAs } from 'hinojs/auth'
import { connect, createTestApp, SocketRefused } from 'hinojs/testing'
import { beforeEach, expect, test } from 'vitest'
import { options } from './app.js'

// The header `x-user` says who is signed in, in place of the cookie.
const as = (name: string) => ({ headers: { 'x-user': name } })
const build = () =>
  createTestApp({
    ...options(),
    overrides: [
      signedInAs((c) => {
        const name = c.req.header('x-user')
        return name ? { name } : null
      }),
    ],
  })
let app: Awaited<ReturnType<typeof build>>
beforeEach(async () => {
  app = await build()
})

test('what one says, everyone in the room hears', async () => {
  const ada = await connect(app, '/chat/lobby', as('ada'))
  const grace = await connect(app, '/chat/lobby', as('grace'))
  expect(await ada.next()).toEqual({ event: 'joined', data: { name: 'grace' } })

  grace.send('say', { text: ' hello ' })
  for (const socket of [ada, grace]) {
    expect(await socket.next('said')).toEqual({
      event: 'said',
      data: { from: 'grace', text: 'hello', at: expect.any(String) },
    })
  }
  grace.close()
  expect(await ada.next()).toEqual({ event: 'left', data: { name: 'grace' } })
})

test('an invalid message is answered, and does not reach the room', async () => {
  const ada = await connect(app, '/chat/lobby', as('ada'))
  ada.send('say', { text: '' })
  expect((await ada.next()).data).toMatchObject({ status: 400, event: 'say', errors: [{ path: 'text' }] })
  expect(ada.messages).toHaveLength(1)
})

test('nobody gets in without a session, or into a room that does not exist', async () => {
  const refused = await connect(app, '/chat/lobby').catch((error) => error)
  expect(refused).toBeInstanceOf(SocketRefused)
  expect(refused.status).toBe(401)
  await expect(connect(app, '/chat/cellar', as('ada'))).rejects.toMatchObject({ status: 404 })
})

test('a route sends to a room', async () => {
  const ada = await connect(app, '/chat/lobby', as('ada'))
  const response = await app.request('/announcements', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user': 'grace' },
    body: JSON.stringify({ room: 'lobby', text: 'Dinner' }),
  })
  expect(response.status).toBe(204)
  expect((await ada.next('said')).data).toMatchObject({ from: 'the house', text: 'Dinner' })
})

test('signing out closes the sockets of that user', async () => {
  const ada = await connect(app, '/chat/lobby', as('ada'))
  const grace = await connect(app, '/chat/lobby', as('grace'))
  await app.request('/sign-out', { method: 'POST', ...as('ada') })
  expect(await ada.closed).toEqual({ code: 4401, reason: 'Signed out' })
  expect(await grace.next('left')).toEqual({ event: 'left', data: { name: 'ada' } })
})

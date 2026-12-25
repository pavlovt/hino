import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { otel } from '../../src/otel/index.js'
import { connect } from '../../src/testing/index.js'
import { as, ChatController, lines, refusal, socketApp } from '../ws/fixture.js'
import { parentOf, startSdk } from './sdk.js'

let sdk: ReturnType<typeof startSdk>
beforeEach(() => {
  sdk = startSdk()
})
afterEach(() => sdk.stop())

test('the upgrade is a request span with status 101, and each message has a span of its own', async () => {
  const { all, logger } = lines()
  const app = await socketApp([ChatController], { logger, accessLog: true, plugins: [otel()] })
  const token = 'secret-token'
  const socket = await connect(
    app,
    '/chat/lobby',
    as('ada', { 'sec-websocket-protocol': `hino.bearer, ${token}` }),
  )
  await refusal(connect(app, '/chat/lobby'))
  socket.send('say', { text: 'x' })
  await socket.next('said')
  await vi.waitFor(() => expect(sdk.spans()).toHaveLength(3))

  const requests = sdk.spans().filter((span) => span.name === 'GET /chat/:room')
  expect(requests.map((span) => span.attributes['http.response.status_code'])).toEqual([101, 401])
  // It has nothing to do with the request that opened the socket an hour ago.
  expect(parentOf(sdk.span('socket.message /chat/:room say'))).toBeUndefined()
  const shown = JSON.stringify([sdk.spans().map(({ name, attributes }) => [name, attributes]), all])
  expect(shown).not.toContain(token)
})

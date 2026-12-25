import { Redis } from 'ioredis'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { redisTransport } from '../../src/events/index.js'
import { connect } from '../../src/testing/index.js'
import { Sockets } from '../../src/ws/index.js'
import { as, ChatController, lines, socketApp, User } from '../ws/fixture.js'

// Needs a Redis server: REDIS_URL=redis://127.0.0.1:6379 pnpm test
const url = process.env.REDIS_URL

describe.skipIf(!url)('sockets on more than one instance, over Redis', () => {
  let client: Redis | undefined
  const redis = () => (client ??= new Redis(url!, { maxRetriesPerRequest: null }))
  const channel = `hino-test-${Date.now()}:sockets`
  afterAll(async () => {
    await client?.quit()
  })

  const instance = (logger?: ReturnType<typeof lines>['logger']) =>
    socketApp([ChatController], {
      logger: logger ?? false,
      sockets: {
        transport: redisTransport(redis(), { channel }),
        caller: (c) => User.find(c),
        rate: false,
      },
    })

  test('a room reaches the sockets of every instance once, in the order they were sent', async () => {
    const [first, second] = [await instance(), await instance()]
    const ada = await connect(first, '/chat/lobby', as('ada'))
    const grace = await connect(second, '/chat/lobby', as('grace'))
    const elsewhere = await connect(second, '/chat/other', as('alan'))
    for (let i = 0; i < 200; i++) ada.send('say', { text: String(i) })
    await vi.waitFor(() => expect(grace.messages).toHaveLength(200), { timeout: 5_000 })
    const texts = (socket: typeof ada) =>
      socket.messages.map(({ data }) => Number((data as { text: string }).text))
    expect(texts(grace)).toEqual(Array.from({ length: 200 }, (_, i) => i))
    expect(texts(ada)).toEqual(texts(grace))
    expect(elsewhere.messages).toEqual([])
    await Promise.all([first.close(), second.close()])
  })

  test('disconnect() closes the sockets of a caller on every instance', async () => {
    const [first, second] = [await instance(), await instance()]
    const mine = [
      await connect(first, '/chat/lobby', as('ada')),
      await connect(second, '/chat/lobby', as('ada')),
    ]
    const other = await connect(second, '/chat/lobby', as('grace'))
    await first.get(Sockets).disconnect('ada')
    for (const socket of mine) expect((await socket.closed).code).toBe(4401)
    other.send('say', { text: 'here' })
    await other.next('said')
    await Promise.all([first.close(), second.close()])
  })

  test('the last words of an app that closes still reach the others', async () => {
    const { all, logger } = lines()
    const [first, second] = [await instance(logger), await instance(logger)]
    const ada = await connect(first, '/chat/lobby', as('ada'))
    const grace = await connect(second, '/chat/lobby', as('grace'))
    ada.send('say', { text: 'bye' })
    await first.close()
    expect((await grace.next('said')).data).toEqual({ from: 'ada', text: 'bye' })
    await second.close()
    expect(all.filter(({ level }) => level === 'error' || level === 'warn')).toEqual([])
  })
})

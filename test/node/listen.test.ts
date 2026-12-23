import { expect, test } from 'vitest'
import {
  Controller,
  createApp,
  Get,
  Injectable,
  inject,
  type OnApplicationShutdown,
} from '../../src/index.js'
import { listen } from '../../src/node/index.js'

test('listen() serves the app and shuts down gracefully', async () => {
  const events: string[] = []
  @Injectable()
  class Db implements OnApplicationShutdown {
    onApplicationShutdown(signal?: string) {
      events.push(`db:down:${signal}`)
    }
  }
  @Controller()
  class Slow {
    db = inject(Db)

    @Get('slow')
    async slow() {
      await new Promise((done) => setTimeout(done, 150))
      events.push('slow:done')
      return { done: true }
    }
  }
  const app = await createApp({ controllers: [Slow], logger: false })
  const server = await listen(app, { port: 0, hostname: '127.0.0.1', signals: false })
  expect(server.port).toBeGreaterThan(0)

  const inFlight = fetch(`http://127.0.0.1:${server.port}/slow`)
  await new Promise((done) => setTimeout(done, 30))
  const closed = server.close('SIGTERM')

  // The request that was already running still completes.
  expect(await (await inFlight).json()).toEqual({ done: true })
  await closed
  expect(events).toEqual(['slow:done', 'db:down:SIGTERM'])
  await expect(fetch(`http://127.0.0.1:${server.port}/slow`)).rejects.toThrow()
  await server.close()
})

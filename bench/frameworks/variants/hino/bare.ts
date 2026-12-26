import { Controller, createApp, HttpCode, type Input, Post } from 'hinojs'
import { listen } from 'hinojs/node'
import type { Context } from 'hono'
import { PlainController, resourceControllers } from './plain.js'

@Controller()
class EchoController {
  // Without a schema the body is not read, so the handler does it.
  @Post('echo')
  @HttpCode(200)
  async echo(_input: Input, c: Context) {
    const { lines } = await c.req.json<{ lines: unknown[] }>()
    return { count: lines.length }
  }
}

export async function start() {
  const app = await createApp({
    controllers: [PlainController, EchoController, ...resourceControllers],
    logger: false,
  })
  return listen(app, { port: 0, hostname: '127.0.0.1' })
}

import { Hono } from 'hono'
import { listen } from './listen.js'
import { plainRoutes, resourceRoutes } from './plain.js'

export function start() {
  const app = new Hono()
  plainRoutes(app)
  app.post('/echo', async (c) => {
    const { lines } = await c.req.json<{ lines: unknown[] }>()
    return c.json({ count: lines.length })
  })
  resourceRoutes(app)
  return listen(app)
}

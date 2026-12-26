import Fastify from 'fastify'
import { listen, plainRoutes, resourceRoutes } from './plain.js'

export async function start() {
  const app = Fastify()
  plainRoutes(app)
  app.post<{ Body: { lines: unknown[] } }>('/echo', ({ body }) => ({ count: body.lines.length }))
  resourceRoutes(app)
  return listen(app)
}

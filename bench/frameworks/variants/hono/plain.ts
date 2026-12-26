// The routes that both groups have.
import type { Env, Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { stream } from 'hono/streaming'
import {
  EXPORT_TYPE,
  exportRows,
  HELLO,
  LAYERS,
  RESOURCES,
  ROWS,
  resourceAnswer,
  TEXT,
} from '../../shared/data.js'

const layer = createMiddleware<{ Variables: { layers: number } }>(async (c, next) => {
  c.set('layers', (c.get('layers') ?? 0) + 1)
  await next()
})

export function plainRoutes<E extends Env>(app: Hono<E>): void {
  app.get('/text', (c) => c.text(TEXT))
  app.get('/json', (c) => c.json(HELLO))
  app.get('/hello/:name', (c) => c.json({ message: `Hello, ${c.req.param('name')}` }))
  app.get('/rows', (c) => c.json(ROWS))
  app.get('/export', (c) => {
    c.header('content-type', EXPORT_TYPE)
    return stream(c, async (out) => {
      for await (const chunk of exportRows()) await out.write(chunk)
    })
  })
  for (let index = 0; index < LAYERS; index++) app.use('/layers', layer)
  app.get('/layers', (c) => c.json({ layers: (c.get as (key: string) => unknown)('layers') }))
}

/** The 200 routes. They go last. */
export function resourceRoutes<E extends Env>(app: Hono<E>): void {
  for (const name of RESOURCES) {
    app.get(`/${name}`, (c) => c.json(resourceAnswer(name)))
    app.post(`/${name}`, (c) => c.json(resourceAnswer(name), 201))
    app.put(`/${name}/:id`, (c) => c.json(resourceAnswer(name, c.req.param('id'))))
    app.delete(`/${name}/:id`, (c) => c.json(resourceAnswer(name, c.req.param('id'))))
    app.get(`/${name}/:id`, (c) => c.json(resourceAnswer(name, c.req.param('id'))))
  }
}

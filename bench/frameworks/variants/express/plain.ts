// The routes that both groups have.
import { pipeline } from 'node:stream/promises'
import type { Express, RequestHandler } from 'express'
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

const layer: RequestHandler = (_req, res, next) => {
  res.locals.layers = (res.locals.layers ?? 0) + 1
  next()
}

export function plainRoutes(app: Express): void {
  app.get('/text', (_req, res) => {
    res.type('text/plain').send(TEXT) // a string is HTML by default
  })
  app.get('/json', (_req, res) => {
    res.json(HELLO)
  })
  app.get('/hello/:name', (req, res) => {
    res.json({ message: `Hello, ${req.params.name}` })
  })
  app.get('/rows', (_req, res) => {
    res.json(ROWS)
  })
  app.get('/export', async (_req, res) => {
    res.type(EXPORT_TYPE)
    await pipeline(exportRows(), res)
  })
  app.get('/layers', ...Array.from({ length: LAYERS }, () => layer), (_req, res) => {
    res.json({ layers: res.locals.layers })
  })
}

/** The 200 routes. They go last. */
export function resourceRoutes(app: Express): void {
  for (const name of RESOURCES) {
    app.get(`/${name}`, (_req, res) => {
      res.json(resourceAnswer(name))
    })
    app.post(`/${name}`, (_req, res) => {
      res.status(201).json(resourceAnswer(name))
    })
    app.put(`/${name}/:id`, (req, res) => {
      res.json(resourceAnswer(name, req.params.id))
    })
    app.delete(`/${name}/:id`, (req, res) => {
      res.json(resourceAnswer(name, req.params.id))
    })
    app.get(`/${name}/:id`, (req, res) => {
      res.json(resourceAnswer(name, req.params.id))
    })
  }
}

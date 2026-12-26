import express from 'express'
import { listen } from './listen.js'
import { plainRoutes, resourceRoutes } from './plain.js'

export function start() {
  const app = express()
  app.use(express.json())
  plainRoutes(app)
  app.post('/echo', (req, res) => {
    res.json({ count: req.body.lines.length })
  })
  resourceRoutes(app)
  return listen(app)
}

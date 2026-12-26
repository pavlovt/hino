import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express'
import multer from 'multer'
import type { ZodType, z } from 'zod'
import { callerOf, me } from '../../shared/caller.js'
import { Checksum } from '../../shared/checksum.js'
import { failure } from '../../shared/data.js'
import {
  CHALLENGE,
  type Issue,
  invalid,
  MALFORMED,
  noRoute,
  PROBLEM_TYPE,
  type Problem,
  problem,
  Refused,
  SIGN_IN,
  tooLarge,
} from '../../shared/errors.js'
import { BODY_LIMIT, UPLOAD_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
import {
  ById,
  created,
  Import,
  Item,
  imported,
  NewBasket,
  NewOrder,
  OrderPage,
  Search,
} from '../../shared/schemas.js'
import { checksumStorage } from './checksum-storage.js'
import { listen } from './listen.js'
import { plainRoutes, resourceRoutes } from './plain.js'

const refuse = (res: Response, document: Problem) => {
  res.status(document.status).type(PROBLEM_TYPE).json(document)
}

const signedIn: RequestHandler = async (req, res, next) => {
  const caller = await callerOf(req.get('authorization'))
  if (!caller) {
    res.set('WWW-Authenticate', CHALLENGE)
    return refuse(res, problem(401, SIGN_IN))
  }
  res.locals.customer = Number(caller.sub)
  res.locals.caller = caller
  next()
}

// Express has no validation. A middleware puts what the schema made of a part into `res.locals`, for
// `req.query` cannot be set in Express 5.
type Valid<P extends Issue['in'], T extends ZodType> = RequestHandler<
  Record<string, string>,
  unknown,
  unknown,
  unknown,
  Record<P, z.output<T>> & { customer: number }
>
const valid =
  <P extends Issue['in'], T extends ZodType>(part: P, schema: T): Valid<P, T> =>
  (req, res, next) => {
    const result = schema.safeParse(req[part])
    if (!result.success) return refuse(res as unknown as Response, invalid(part, result.error))
    Object.assign(res.locals, { [part]: result.data })
    next()
  }

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof Refused) return refuse(res, problem(error.status, error.message))
  // What `express.json()` and Multer report.
  if (error.type === 'entity.too.large') return refuse(res, problem(413, tooLarge(error.limit)))
  if (error.type === 'entity.parse.failed') return refuse(res, problem(400, MALFORMED))
  if (error.code === 'LIMIT_FILE_SIZE') return refuse(res, problem(413, tooLarge(UPLOAD_LIMIT)))
  refuse(res, problem(500))
}

export const start = (services: Services) => startWith(services)

export function startWith({ shop, feed }: Services, etag = true) {
  const app = express()
  if (!etag) app.set('etag', false)
  app.disable('x-powered-by')
  app.use(express.json({ limit: BODY_LIMIT }))

  plainRoutes(app)
  app.get('/search', valid('query', Search), (_req, res) => {
    res.json(res.locals.query)
  })
  app.post('/items', valid('body', Item), (_req, res) => {
    res.status(201).json(created(res.locals.body))
  })
  app.post('/imports', valid('body', Import), (_req, res) => {
    res.status(201).json(imported(res.locals.body))
  })
  app.get('/failure', () => {
    throw failure()
  })

  const limits = { fileSize: UPLOAD_LIMIT, files: 1 }
  app.post('/files', multer({ storage: multer.memoryStorage(), limits }).single('file'), (req, res) => {
    if (!req.file) throw new Refused(400, 'There is no file')
    const sum = new Checksum()
    sum.add(req.file.buffer)
    res.status(201).json(sum.of(req.file.originalname))
  })
  app.post('/files/stream', multer({ storage: checksumStorage, limits }).single('file'), (req, res) => {
    if (!req.file?.sum) throw new Refused(400, 'There is no file')
    res.status(201).json(req.file.sum.of(req.file.originalname))
  })
  app.get('/feed', async (_req, res) => {
    const events = feed.subscribe()
    res.on('close', () => void events.return?.())
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    for await (const { id, event, data } of events) {
      res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }
  })

  app.get('/me', signedIn, (_req, res) => {
    res.json(me(res.locals.caller))
  })
  app.get('/overview', signedIn, async (_req, res) => {
    res.json(await shop.overview(res.locals.customer))
  })
  app.post('/baskets', signedIn, valid('body', NewBasket), async (_req, res) => {
    res.status(201).json(await shop.open(res.locals.customer, res.locals.body.total))
  })
  app.get('/products/:id', valid('params', ById), async (_req, res) => {
    res.json(await shop.product(res.locals.params.id))
  })
  app.get('/orders', signedIn, valid('query', OrderPage), async (_req, res) => {
    res.json(await shop.orders(res.locals.customer, res.locals.query))
  })
  app.get('/orders/:id', signedIn, valid('params', ById), async (_req, res) => {
    res.json(await shop.order(res.locals.customer, res.locals.params.id))
  })
  app.post('/orders', signedIn, valid('body', NewOrder), async (_req, res) => {
    res.status(201).json(await shop.place(res.locals.customer, res.locals.body))
  })

  resourceRoutes(app)
  app.use((req, res) => refuse(res, problem(404, noRoute(req.method, req.path))))
  app.use(onError)
  return listen(app)
}

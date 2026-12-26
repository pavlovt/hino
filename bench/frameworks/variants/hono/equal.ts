import { zValidator } from '@hono/zod-validator'
import { type Context, Hono, type MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { streamSSE } from 'hono/streaming'
import type { ZodSafeParseResult, ZodType } from 'zod'
import { type Caller, callerOf, me } from '../../shared/caller.js'
import { Checksum } from '../../shared/checksum.js'
import { failure } from '../../shared/data.js'
import {
  CHALLENGE,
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
  Upload,
} from '../../shared/schemas.js'
import { listen } from './listen.js'
import { plainRoutes, resourceRoutes } from './plain.js'

type Env = { Variables: { caller: Caller } }

export const refuse = (c: Context, document: Problem, headers: Record<string, string> = {}) =>
  c.json(document, document.status as 400, { 'content-type': PROBLEM_TYPE, ...headers })

const signedIn = createMiddleware<Env>(async (c, next) => {
  const caller = await callerOf(c.req.header('authorization'))
  if (!caller) return refuse(c, problem(401, SIGN_IN), { 'www-authenticate': CHALLENGE })
  c.set('caller', caller)
  await next()
})
const customerOf = (c: Context<Env>) => Number(c.get('caller').sub)

export type Limit = (maxSize: number) => MiddlewareHandler

/** Hono's own. It looks at `c.req.raw.body`, for which the adapter for Node makes a whole `Request`. */
export const documentedLimit: Limit = (maxSize) =>
  bodyLimit({ maxSize, onError: (c) => refuse(c, problem(413, tooLarge(maxSize))) })

/** How a schema is run. Default: `safeParseAsync()`. */
export interface Parse {
  validationFunction: (schema: ZodType, value: unknown) => ZodSafeParseResult<unknown>
}

const validators = (options?: Parse) => {
  // Its types want to know the schema here, and ours is any.
  const parse = options as undefined
  return {
    params: <T extends ZodType>(schema: T) =>
      zValidator(
        'param',
        schema,
        (result, c) => {
          if (!result.success) return refuse(c, invalid('params', result.error))
        },
        parse,
      ),
    query: <T extends ZodType>(schema: T) =>
      zValidator(
        'query',
        schema,
        (result, c) => {
          if (!result.success) return refuse(c, invalid('query', result.error))
        },
        parse,
      ),
    json: <T extends ZodType>(schema: T) =>
      zValidator(
        'json',
        schema,
        (result, c) => {
          if (!result.success) return refuse(c, invalid('body', result.error))
        },
        parse,
      ),
    form: <T extends ZodType>(schema: T) =>
      zValidator(
        'form',
        schema,
        (result, c) => {
          if (!result.success) return refuse(c, invalid('body', result.error))
        },
        parse,
      ),
  }
}

export const start = (services: Services) => startWith(services, documentedLimit)

export function startWith({ shop, feed }: Services, limit: Limit, parse?: Parse) {
  const { params, query, json, form } = validators(parse)
  const app = new Hono<Env>()
  app.notFound((c) => refuse(c, problem(404, noRoute(c.req.method, c.req.path))))
  app.onError((error, c) => {
    if (error instanceof Refused) return refuse(c, problem(error.status, error.message))
    // The validator throws this for a body that it cannot parse.
    if (error instanceof HTTPException && error.status === 400) return refuse(c, problem(400, MALFORMED))
    return refuse(c, problem(500))
  })

  plainRoutes(app)
  app.get('/search', query(Search), (c) => c.json(c.req.valid('query')))
  app.post('/items', limit(BODY_LIMIT), json(Item), (c) => c.json(created(c.req.valid('json')), 201))
  app.post('/imports', limit(BODY_LIMIT), json(Import), (c) => c.json(imported(c.req.valid('json')), 201))
  app.get('/failure', () => {
    throw failure()
  })

  app.post('/files', limit(UPLOAD_LIMIT), form(Upload), async (c) => {
    const { file } = c.req.valid('form')
    const sum = new Checksum()
    sum.add(new Uint8Array(await file.arrayBuffer()))
    return c.json(sum.of(file.name), 201)
  })
  app.get('/feed', (c) =>
    streamSSE(c, async (stream) => {
      const events = feed.subscribe()
      stream.onAbort(() => void events.return?.())
      for await (const { id, event, data } of events) {
        await stream.writeSSE({ id: String(id), event, data: JSON.stringify(data) })
      }
    }),
  )

  app.get('/me', signedIn, (c) => c.json(me(c.get('caller'))))
  app.get('/overview', signedIn, async (c) => c.json(await shop.overview(customerOf(c))))
  app.post('/baskets', limit(BODY_LIMIT), signedIn, json(NewBasket), async (c) =>
    c.json(await shop.open(customerOf(c), c.req.valid('json').total), 201),
  )
  app.get('/products/:id', params(ById), async (c) => c.json(await shop.product(c.req.valid('param').id)))
  app.get('/orders', signedIn, query(OrderPage), async (c) =>
    c.json(await shop.orders(customerOf(c), c.req.valid('query'))),
  )
  app.get('/orders/:id', signedIn, params(ById), async (c) =>
    c.json(await shop.order(customerOf(c), c.req.valid('param').id)),
  )
  app.post('/orders', limit(BODY_LIMIT), signedIn, json(NewOrder), async (c) =>
    c.json(await shop.place(customerOf(c), c.req.valid('json')), 201),
  )

  resourceRoutes(app)
  return listen(app)
}

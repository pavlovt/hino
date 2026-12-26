// Fastify as most of its applications are: JSON Schema, checked by Ajv, and a schema for each answer, from
// which Fastify makes a serializer. The settings of Ajv are Fastify's own: it converts types, sets defaults,
// removes what is not in the schema and stops at the first mistake.
import Fastify from 'fastify'
import { me } from '../../shared/caller.js'
import { failure } from '../../shared/data.js'
import { BODY_LIMIT } from '../../shared/limits.js'
import type { Services } from '../../shared/run.js'
import {
  created,
  type Import,
  type Item,
  imported,
  type NewOrder,
  type OrderPage,
} from '../../shared/schemas.js'
import { customerOf, errors, files, Invalid, signedIn } from '../fastify/common.js'
import { listen, plainRoutes, resourceRoutes } from '../fastify/plain.js'
import * as schemas from './schemas.js'

export async function start({ shop, feed }: Services) {
  const app = Fastify({ bodyLimit: BODY_LIMIT })
  errors(app)
  app.decorateRequest('caller', null)

  plainRoutes(app, schemas.answers)
  app.get('/search', { schema: schemas.search }, ({ query }) => query)
  app.post<{ Body: Item }>('/items', { schema: schemas.createItem }, ({ body }, reply) =>
    reply.code(201).send(created(body)),
  )
  app.post<{ Body: Import }>('/imports', { schema: schemas.importLines }, ({ body }, reply) =>
    reply.code(201).send(imported(body)),
  )
  app.get('/failure', () => {
    throw failure()
  })
  app.get<{ Params: { id: number } }>('/products/:id', { schema: schemas.showProduct }, ({ params }) =>
    shop.product(params.id),
  )
  await files(app, feed, schemas.answers.file)

  await app.register(async (guarded) => {
    guarded.addHook('onRequest', signedIn)
    guarded.get('/me', { schema: schemas.showMe }, ({ caller }) => me(caller!))
    guarded.get('/overview', { schema: schemas.overview }, (request) => shop.overview(customerOf(request)))
    guarded.post<{ Body: { total: number } }>(
      '/baskets',
      { schema: schemas.openBasket },
      async (request, reply) =>
        reply.code(201).send(await shop.open(customerOf(request), request.body.total)),
    )
    guarded.get<{ Querystring: Omit<OrderPage, 'since' | 'until'> & { since?: string; until?: string } }>(
      '/orders',
      { schema: schemas.listOrders },
      (request) => {
        const { since, until, ...page } = request.query
        return shop.orders(customerOf(request), {
          ...page,
          since: since === undefined ? undefined : new Date(since),
          until: until === undefined ? undefined : new Date(until),
        })
      },
    )
    guarded.get<{ Params: { id: number } }>('/orders/:id', { schema: schemas.showOrder }, (request) =>
      shop.order(customerOf(request), request.params.id),
    )
    guarded.post<{ Body: NewOrder }>('/orders', { schema: schemas.placeOrder }, async (request, reply) => {
      const { lines } = request.body
      // JSON Schema has no rule for one field of a list being unique.
      if (new Set(lines.map((line) => line.productId)).size !== lines.length) {
        throw new Invalid([{ in: 'body', path: 'lines', message: 'A product may be in an order once' }])
      }
      return reply.code(201).send(await shop.place(customerOf(request), request.body))
    })
  })

  resourceRoutes(app, schemas.answers)
  return listen(app)
}

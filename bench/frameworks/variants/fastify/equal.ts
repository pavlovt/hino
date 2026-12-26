import Fastify from 'fastify'
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod'
import { me } from '../../shared/caller.js'
import { failure } from '../../shared/data.js'
import { BODY_LIMIT } from '../../shared/limits.js'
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
import { customerOf, errors, files, signedIn } from './common.js'
import { listen, plainRoutes, resourceRoutes } from './plain.js'

export async function start({ shop, feed }: Services) {
  const app = Fastify({ bodyLimit: BODY_LIMIT }).withTypeProvider<ZodTypeProvider>()
  app.setValidatorCompiler(validatorCompiler)
  // Used only where a route has a schema for its answer, and none has.
  app.setSerializerCompiler(serializerCompiler)
  errors(app)
  app.decorateRequest('caller', null)

  plainRoutes(app)
  app.get('/search', { schema: { querystring: Search } }, ({ query }) => query)
  app.post('/items', { schema: { body: Item } }, ({ body }, reply) => reply.code(201).send(created(body)))
  app.post('/imports', { schema: { body: Import } }, ({ body }, reply) =>
    reply.code(201).send(imported(body)),
  )
  app.get('/failure', () => {
    throw failure()
  })
  app.get('/products/:id', { schema: { params: ById } }, ({ params }) => shop.product(params.id))
  await files(app, feed)

  // A plugin has its own hooks: this one is for the routes in it, and for no other.
  await app.register(async (plugin) => {
    const guarded = plugin.withTypeProvider<ZodTypeProvider>()
    guarded.addHook('onRequest', signedIn)
    guarded.get('/me', ({ caller }) => me(caller!))
    guarded.get('/overview', (request) => shop.overview(customerOf(request)))
    guarded.post('/baskets', { schema: { body: NewBasket } }, async (request, reply) =>
      reply.code(201).send(await shop.open(customerOf(request), request.body.total)),
    )
    guarded.get('/orders', { schema: { querystring: OrderPage } }, (request) =>
      shop.orders(customerOf(request), request.query),
    )
    guarded.get('/orders/:id', { schema: { params: ById } }, (request) =>
      shop.order(customerOf(request), request.params.id),
    )
    guarded.post('/orders', { schema: { body: NewOrder } }, async (request, reply) =>
      reply.code(201).send(await shop.place(customerOf(request), request.body)),
    )
  })

  resourceRoutes(app)
  return listen(app)
}

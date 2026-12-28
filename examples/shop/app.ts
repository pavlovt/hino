/**
 * A shop as a small project: products, orders and payment, with the features together as an
 * application needs them. Stock that stays right under concurrent orders, one transaction over several
 * services (Drizzle), sign-in by token, permissions for each order, idempotent payment, a signed
 * webhook, mail through the outbox, a cache and files. README.md has the map of the files and "how do I
 * add a ...".
 *
 * Guides: docs/repositories.md, docs/permissions.md, docs/idempotency.md, docs/outbox.md,
 * docs/webhooks.md, docs/cache.md.
 *
 * Not like Nest: there is no module for products or orders. A folder is only a folder, a
 * controller is listed below, and a service is found because something injects it.
 */
import { type AppOptions, createApp } from 'hinojs'
import { SignedIn } from 'hinojs/auth'
import { jwtAuth } from 'hinojs/auth/jwt'
import { cache, redisStore as cacheStore } from 'hinojs/cache'
import { databaseErrors } from 'hinojs/drizzle'
import { idempotency, redisStore as idempotencyStore } from 'hinojs/idempotency'
import { mail } from 'hinojs/mail'
import { openapi } from 'hinojs/openapi'
import { outbox } from 'hinojs/outbox'
import { queues } from 'hinojs/queue'
import { redisStore as limitStore, rateLimit } from 'hinojs/rate-limit'
import { schedule } from 'hinojs/schedule'
import { storage } from 'hinojs/storage'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { Caller, type Claims, permits } from './access.js'
import { AccountController } from './accounts/accounts.controller.js'
import type { Adapters } from './adapters.js'
import { Env } from './config.js'
import { Database } from './database.js'
import { AbandonedOrders } from './orders/abandoned.js'
import { OrderController } from './orders/orders.controller.js'
import { PaymentController } from './payments/payments.controller.js'
import { PhotoController } from './products/photos.controller.js'
import { ProductController } from './products/products.controller.js'
import { outboxMessages } from './schema.js'

/** Everything that differs between a laptop, a test and production comes in as `adapters`. */
export const options = ({ env, redis, queue, transport, files, providers }: Adapters) =>
  ({
    controllers: [AccountController, ProductController, PhotoController, OrderController, PaymentController],
    providers: [{ provide: Env, useValue: env }, AbandonedOrders, ...providers],
    plugins: [
      // The first plugin stops last: the others still need the connection when they stop.
      { name: 'redis', stop: async () => void (await redis?.quit()) },
      jwtAuth<Claims>({ secret: () => env.JWT_SECRET, alg: 'HS256', permissions: () => permits }),
      rateLimit({
        limit: 300,
        window: 60_000,
        key: (c) => Caller.find(c)?.sub,
        ...(redis && { store: limitStore(redis, { prefix: 'shop:rate-limit:' }) }),
      }),
      idempotency({
        caller: (c) => Caller.find(c)?.sub,
        ...(redis && { store: idempotencyStore(redis, { prefix: 'shop:idempotency:' }) }),
      }),
      cache(redis ? { store: cacheStore(redis, { prefix: 'shop:cache:' }) } : {}),
      storage({ adapter: files }),
      queues(queue ? { adapter: queue } : {}),
      mail({ transport, from: { name: 'Shop', address: env.MAIL_FROM } }),
      outbox({ database: Database, table: outboxMessages }),
      schedule(),
      openapi({
        info: { title: 'Shop', version: '1.0.0' },
        ui: 'docs',
        // For everybody: a browser that opens the page has no token for the guard below.
        public: true,
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
        security: [{ bearer: [] }],
      }),
    ],
    // Every route needs a token unless it says @Public(), so a forgotten decorator closes a route.
    guards: [SignedIn],
    requireGuards: true,
    // The photos of the products are for the pages of a front end, which has another origin.
    middleware: [requestId(), secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })],
    ...(env.TRUST_PROXY && { trustProxy: env.TRUST_PROXY }),
    // The path, the status and the time of each request. No query, no body and no address.
    accessLog: { skip: (c) => c.req.path.startsWith('/health') },
    health: { live: true, ready: true },
    mapError: databaseErrors({
      users_email_unique: 'That email is already registered',
      products_sku_unique: 'A product with that SKU is already there',
    }),
  }) satisfies AppOptions

export const buildApp = (adapters: Adapters) => createApp(options(adapters))

/** The back end of the store: its services, the GraphQL endpoint, and the routes for the photos. */
import { buildSchema } from 'graphql'
import { type AppOptions, inject } from 'hinojs'
import { betterAuthPlugin } from 'hinojs/better-auth'
import { events } from 'hinojs/events'
import { graphql } from 'hinojs/graphql'
import { type MailTransport, mail } from 'hinojs/mail'
import { queues } from 'hinojs/queue'
import { type StorageAdapter, storage } from 'hinojs/storage'
import { makeAuth } from './auth.js'
import { Env, PREFIX, type Settings } from './config.js'
import { Database } from './database.js'
import { mapDatabaseErrors } from './errors.js'
import { limits, listSizes } from './list-sizes.js'
import { SENDER } from './mails.js'
import { FakePayments, PaymentProvider } from './payments.js'
import { PhotoController } from './photos.js'
import { resolvers } from './resolvers/index.js'
import { withScalars } from './scalars.js'
import { typeDefs } from './type-defs.js'

/** What depends on where the store runs. */
export interface Surroundings {
  env: Settings
  files: StorageAdapter
  mails: MailTransport
}

export const storeOptions = ({ env, files, mails }: Surroundings) =>
  ({
    prefix: PREFIX,
    controllers: [PhotoController],
    providers: [
      { provide: Env, useValue: env },
      FakePayments,
      { provide: PaymentProvider, useExisting: FakePayments },
    ],
    plugins: [
      // The cookie of the session, and better-auth's own routes under /api/auth.
      betterAuthPlugin({
        auth: () => makeAuth(inject(Database).db, { secret: env.BETTER_AUTH_SECRET, url: env.APP_URL }),
        bodyLimit: 100_000,
      }),
      // In this process only. More than one needs a `transport`, for `Subscription.stockChanged`.
      events(),
      storage({ adapter: files }),
      // The queue is in the memory: a mail that waits is lost with the process.
      queues(),
      mail({ transport: mails, from: SENDER }),
      graphql({
        schema: withScalars(buildSchema(typeDefs)),
        resolvers,
        // The catalogue is for everybody. With `requireGuards`, each field of `Query`, `Mutation` and
        // `Subscription` has a guard or says `@Public()`, or the app does not start.
        public: true,
        maxDepth: limits.maxDepth,
        maxRootFields: limits.maxRootFields,
        cost: { max: limits.cost, fields: listSizes },
        // Counted by address: the one field is open, so nobody has asked yet who the caller is.
        subscriptions: true,
        introspection: env.DEVELOPMENT,
        ui: env.DEVELOPMENT && `${PREFIX}/graphiql`,
      }),
    ],
    requireGuards: true,
    mapError: mapDatabaseErrors,
  }) satisfies AppOptions

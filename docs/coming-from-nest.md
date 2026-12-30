# Coming from Nest

Hino keeps Nest's names where the idea is the same, and differs where standard decorators
or Hono make another shape better. This page lists both. [Hino for agents](for-agents.md)
has the same differences as mistakes: the code a Nest habit writes, the error it gets, and
the code to write.

[Plan a migration](migrating.md) is how to move an app that is in production, step by step.
[Moving an app](#moving-an-app) below is what is special to Nest.

## The same

| Nest | Hino |
|---|---|
| `@Controller('users')` | the same |
| `@Get()`, `@Post()`, `@Put()`, `@Patch()`, `@Delete()`, `@Options()`, `@All()` | the same |
| `@HttpCode()`, `@Header()`, `@Redirect()` | the same |
| `@Injectable({ scope: Scope.REQUEST })` | the same |
| `{ provide, useValue / useClass / useFactory / useExisting }` | the same |
| `@UseGuards()`, `CanActivate`, `ExecutionContext` | the same |
| `@SetMetadata()`, `Reflector.createDecorator()` | `@SetMetadata()`, `createDecorator()` |
| `HttpException`, `NotFoundException`, `BadRequestException`, ... | the same |
| `OnApplicationBootstrap`, `OnApplicationShutdown` | the same |
| `@Sse()` | the same name; the handler returns an async iterable, not an Observable |
| a replay of missed events by `Last-Event-ID`, written by hand | `EventLog` ([Streaming](streaming.md#resuming-after-a-lost-connection)) |
| `@Version()`, `@Controller({ path, version })` | the same; `createApp({ versioning })` instead of `app.enableVersioning()` |

## Different

### Inputs are declared on the route, not on parameters

Standard decorators have no parameter decorators, so there is no `@Body()` or `@Param()`.
The route decorator takes the schemas, and the handler receives one `input` object and the
Hono context.

```ts no-check
// Nest
@Post(':id/notes')
create(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateNoteDto) {}
```

```ts
// Hino
const createNote = { params: z.object({ id: z.coerce.number() }), body: CreateNote }

@Controller('users')
class NoteController {
  @Post(':id/notes', createNote)
  create({ params, body }: Input<typeof createNote>, c: Context) {}
}
```

The types of `params` and `body` come from the schemas, and the compiler rejects a handler
that disagrees with them. See [Validation and contracts](validation.md).

### Services are injected with `inject()`

Constructor injection by type needs `emitDecoratorMetadata`. Hino uses a function instead,
in a field initialiser or in the constructor.

```ts no-check
// Nest
constructor(private readonly users: UserService) {}
```

```ts
// Hino
private users = inject(UserService)
```

### No modules

A class with `@Injectable()` provides itself the first time something injects it. There is
no `@Module`, no `imports` and no `exports`. `createApp({ providers })` is only for values,
factories, replacements, and classes that must exist even though nothing injects them.

### Pipes, interceptors and exception filters

| Nest | Hino |
|---|---|
| `ValidationPipe`, `ParseIntPipe` | the route's schemas |
| `helmet`, `app.enableCors()` | Hono's middleware: see [Middleware](middleware.md) |
| `@nestjs/throttler`, `@Throttle()`, `@SkipThrottle()` | the `rateLimit()` plugin, `@RateLimit()` and `@RateLimit(false)`: see [Rate limiting](rate-limiting.md) |
| `@nestjs/cache-manager`, `CACHE_MANAGER`, `CacheInterceptor`, `@CacheTTL()` | the `cache()` plugin and `inject(Cache)` in the service. `get`, then `set` on a miss, is `getOrSet`: `set` says that a value has changed, and other instances drop theirs. No route's response is cached: see [Cache](cache.md) |
| the `dataloader` package, `nestjs-dataloader` | a `Loader` of `hinojs/loader` with `Scope.REQUEST`: see [Batching](batching.md) |
| `@nestjs-modules/mailer`, `MailerModule.forRoot()`, `MailerService.sendMail()` | the `mail()` plugin and `inject(Mailer).send()`, which queues; `sendNow()` sends at once: see [Mail](mail.md) |
| `nestjs-i18n`, `I18nService.t()`, `@I18nLang()`, `I18nValidationPipe` | `defineMessages()`, the `i18n()` plugin, `messages.current().t()`: see [Translations](i18n.md) |
| `redlock`, `nestjs-redlock`, `@Redlock()` | `inject(Locks).run(name, work)` and the `locks()` plugin: see [Locks](locks.md) |
| `@nestjs/resilience`, `retry()` and `timeout()` of RxJS on an `HttpService` | the functions `retry()`, `timeout()` and `circuitBreaker()` of `hinojs/resilience`: see [Retries, timeouts and circuit breakers](resilience.md) |
| an interceptor that keeps responses by `Idempotency-Key` | `@Idempotent()` and the `idempotency()` plugin: see [Idempotency keys](idempotency.md) |
| `rawBody: true` of `NestFactory.create`, and a guard that checks a signature | `webhookSignature()` from `hinojs/webhooks`; `rawBody(c)` and `@Use(keepRawBody)` for the bytes: see [Webhooks received](webhooks.md) |
| `createApplicationContext()`, nest-commander, the REPL | `runTask()`, `runCommands()` and `consoleCommand` from `hinojs/tasks` ([Tasks](tasks.md)) |
| `nestjs-otel`, `@opentelemetry/instrumentation-nestjs-core` | the `otel()` plugin of `hinojs/otel`; the SDK is set up as before: see [OpenTelemetry](opentelemetry.md) |
| Interceptors | middleware with `@Use()`: a Hono function, or a class with `use(c, next)` that can `inject()` |
| `ClassSerializerInterceptor` | the route's `response` schema |
| Exception filters | every error is rendered as `application/problem+json`; `createApp({ mapError })` turns your own errors into HTTP errors |
| `@Render()` with a view engine set on the app | `@Render()` with the `braceml()` plugin; an error on a page is a page, from `errorViews`: see [Views](views.md) |
| `NestMiddleware` classes, configured in a module | a class that implements `Middleware`, in `@Use()` or `createApp({ middleware })` |
| `request.user`, `@Req()` | `createContextKey<User>('user')`: `set(c, user)` in the guard, `get(c)` in the handler |
| `@nestjs/passport`, a strategy class, `AuthGuard('jwt')` | an authenticator and the guard `SignedIn` from `hinojs/auth`; for tokens `jwtAuth()` from `hinojs/auth/jwt` |
| `@nestjs/jwt`, `JwtModule`, `JwtService` | `sign()` and `verify()` from `hono/jwt` |
| a `RolesGuard` of your own with `Reflector` | `RolesGuard` from `hinojs/auth`, with `roles: (user) => user.roles` |
| `@casl/ability`, a `PoliciesGuard` and `@CheckPolicies()` | `@Permission('order', 'update')` from `definePermissions()` of `hinojs/auth`, and `may.require('order', 'update', order)` in the handler for the record. The CASL ability goes behind the `permissions` option: see [Permissions](permissions.md#casl) |
| `AuthGuard(['api-key', 'jwt'])` | `firstOf(apiKeys, jwtAuthenticator({ … }))` as the `authenticator` of `auth()`. Wrong credentials of the first are a `401`; Passport would try the next |
| `overrideGuard(AuthGuard).useValue(...)` in a test | `signedInAs(user)` in `overrides` |
| `@thallesp/nestjs-better-auth`: `AuthModule.forRoot({ auth })`, its `AuthGuard` | `betterAuthPlugin({ auth })` from `hinojs/better-auth`, and `SignedIn` |
| its `@AllowAnonymous()`, `@OptionalAuth()`, `@Session()` | `@Public()`; `@Public()` with `inject(Auth).find(c, Session)`; `Session.get(c)`: see [better-auth](better-auth.md) |
| `@nestjs/graphql`: `@Resolver(() => Book)`, `@Query()`, `@Mutation()`, `@ResolveField()` | the same names from `hinojs/graphql`, with the type as a text: `@Resolver('Book')`. The classes do not make the schema. In place of `@Args()`, `@Context()` and `@Parent()` a method gets `(args, c, info)`, and with `@ResolveField()` `(parent, args, c, info)`: see [GraphQL](graphql.md#resolver-classes). What a `@Subscription()` method yields is the value of the field, not `{ field: value }`: see [Subscriptions](graphql.md#subscriptions) |
| `@UseGuards()` on a resolver, `GqlExecutionContext` | `@UseGuards()` too, with the same `ExecutionContext` as for a route, and `context.field`. It runs once for a request and a field, in a mutation again for each field of `Mutation`, and gets no arguments |
| `forwardRef(() => OrderService)` | `inject.lazy(OrderService)`, which returns a getter |
| `cookie-parser`, `request.cookies` | a `cookies` schema on the route, or `input.cookies` |
| `@Res()`, `res.status(202).json(value)` | `return reply(202, value)`; with `responses` on the route each status has its schema |
| the body parser's `limit`, 100 kB by default | `createApp({ bodyLimit })` and `@BodyLimit()`, 1 MiB by default |
| `FileInterceptor`, `@UploadedFile()`, `ParseFilePipe` | `z.file()` in the route's `body` schema: see [Uploads](uploads.md) |
| multer's `diskStorage` | `uploadParts(c, limits)` from `hinojs/upload`, and `put` of `Storage` from `hinojs/storage`: see [File storage](storage.md) |
| `StreamableFile`, `@aws-sdk/client-s3` in a service of your own | `inject(Storage)`: `put`, `get`, `delete` and signed URLs, on the disk or S3 |
| `@WebSocketGateway()`, `@SubscribeMessage()`, `handleConnection()`, `server.to(room).emit()` | `@Socket(path, schemas)` on a method of a controller, which returns one handler for each event; `socket.onClose()`, `socket.room(name).send()`, and the `sockets()` plugin of `hinojs/ws`: see [WebSockets](websockets.md#not-like-nest) |

### The database

There is no `TypeOrmModule` and nothing like it. A database is one provider that you write,
and [Database](database.md) shows it with Drizzle. For `find()`, `save()` and a transaction
that needs no `manager`, a service can extend a base class for its table:
[Repositories](repositories.md).

| Nest | Hino |
|---|---|
| `TypeOrmModule.forRoot()`, `forFeature()` | one `Database` provider; nothing to register for a table |
| `@InjectRepository(User)` | `inject(Database).db` and the table from `schema.ts` |
| `Repository<User>` and its `find()`, `save()` | `class UserService extends Repository('users')` from `hinojs/drizzle` |
| `@VersionColumn()`, `setLock('pessimistic_write')` | `Repository('users', { version: 'version' })`, `getById(id, { lock: 'update' })`: see [Concurrency](concurrency.md) |
| `dataSource.transaction((manager) => ...)` | `this.transaction(() => ...)`; nothing is passed on |
| an outbox entity and a cron job that sends its rows | `inject(Outbox).add(queue, payload)` inside `transaction()`, and the `outbox()` plugin: see [Outbox](outbox.md) |
| entity classes with decorators | tables in `schema.ts`, with no decorators |
| a DTO class next to the entity | `createInsertSchema(users)` |
| `synchronize: true` | `drizzle-kit push`, on a local database only |
| TypeORM's migration commands | `drizzle-kit generate` and `drizzle-kit migrate` |

### `ExecutionContext`

A guard reads the request from `context.c`, the Hono context. `context.getClass()`,
`context.getHandler()` and `context.getMetadata(key)` replace `Reflector`.

### `@Public()` is built in

In Nest, `@Public()` is a pattern you write yourself. In Hino it is a decorator with a
fixed meaning: no guards run for that route. See [Guards and access rules](guards.md).

### Empty results

A handler that returns nothing answers `204 No Content`. Nest answers `200` with an empty
body.

## Not there

Modules, dynamic modules, pipes, interceptors, exception-filter classes, parameter
decorators, gateway classes, Socket.IO, microservice transports and the CLI are not part of Hino.

What `NestFactory.createApplicationContext()` and nest-commander do, `runTask()` and
`runCommands()` of [`hinojs/tasks`](tasks.md) do.

## Moving an app

### Two apps need two builds

Nest needs `experimentalDecorators` and `emitDecoratorMetadata`. Hino needs both of them off. One
`tsconfig.json` cannot do both, so while the two apps run together they are two projects, each with its own
settings and its own output:

```text
apps/old     Nest: experimentalDecorators and emitDecoratorMetadata on
apps/api     Hino: standard decorators
packages/*   what both use: schemas, types, the database client. No decorators in here
```

`apps/api` imports the **compiled** Nest app, not its source. If the compiler of one project reads the source of
the other, it compiles it with the wrong decorators: the build has errors such as `TS1241`, or the app fails at
the start.

The Nest app does not listen by itself any more. It gives its request function to the server of
[Plan a migration](migrating.md#both-apps-on-one-server):

```ts no-check
// apps/old/src/app.ts
export async function startOldApp() {
  const app = await NestFactory.create(AppModule)
  await app.init() // not listen()
  return { oldApp: app.getHttpAdapter().getInstance(), close: () => app.close() }
}
```

That is for the Express adapter. With the Fastify adapter, use `getInstance().routing`. A Nest gateway listens
on a server of its own making, so a gateway needs a port of its own until it has moved.

### TypeORM while both apps run

TypeORM's entity classes need `experimentalDecorators` and `emitDecoratorMetadata`, and Hino needs both off.
TypeORM in the Hino package is not supported. The entities stay in `apps/old`, and nothing of `apps/api` or
`packages/*` imports their source. Compiled with Hino's settings they give `TS1240`, and `TypeError: Cannot read
properties of undefined (reading 'constructor')` at the start. `apps/old` is built with `tsc`, or another
compiler that writes the decorator metadata. `tsx` does not write it: an entity whose column has no `type` then
fails with `ColumnTypeUndefinedError`.

The new routes read the same database through a second, small client, here [Drizzle](database.md). Declare
only the tables and the columns that the moved routes use:

```ts
// apps/api/src/database.ts
import { drizzle } from 'drizzle-orm/node-postgres'
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import {
  createConfig,
  type HealthIndicator,
  Injectable,
  inject,
  Logger,
  type OnApplicationShutdown,
} from 'hinojs'
import { Pool } from 'pg'
import { z } from 'zod'

// The names that TypeORM gave: the table of `class User` is "user", a column has the property's name.
export const users = pgTable('user', {
  id: integer().primaryKey(),
  email: text().notNull(),
  displayName: text().notNull(),
  deletedAt: timestamp(), // @DeleteDateColumn()
})

export const Env = createConfig(z.object({ DATABASE_URL: z.url() }), { name: 'environment' })

@Injectable()
export class Database implements HealthIndicator, OnApplicationShutdown {
  private pool = new Pool({ connectionString: inject(Env).DATABASE_URL, max: 5 })
  readonly db = drizzle({ client: this.pool })

  constructor() {
    const logger = inject(Logger)
    this.pool.on('error', ({ message }) => logger.warn('Database connection lost', { message }))
  }

  async checkHealth() {
    await this.pool.query('select 1')
  }

  async onApplicationShutdown() {
    await this.pool.end()
  }
}
```

- **TypeORM keeps the schema** until the last table has moved: run no migration of Drizzle Kit before that.
- **What TypeORM does in the application does not happen here.** A row that `softDelete()` marked is still
  returned, so filter with `isNull(users.deletedAt)`. A write of the new client runs no subscriber, listener or
  transformer of TypeORM, and does not raise a `@VersionColumn()` or set an `@UpdateDateColumn()`. Move the
  writes of a table after you have found all of these.
- **It is a second pool**, so count its connections: see [Plan a migration](migrating.md#the-database). A
  transaction cannot cross the two clients.

### In which order

1. **Shared code first.** Replace DTO classes of `class-validator` by zod schemas in a shared package. Nest 12
   can use the same schemas, so this can be done, and tested, before any route moves.
2. **A module at a time**, starting with one that few others import. Its providers become `@Injectable()` classes
   with `inject()`, and the module class goes away.
3. **Modules that import each other** move together. If a service of a moved module is still needed by Nest,
   leave the service in the shared package without decorators, and make it with `useFactory` in both apps.
4. **Global things last**: `APP_GUARD`, `APP_INTERCEPTOR`, `APP_FILTER` and `APP_PIPE`. Write down what each does
   for a route before you move the first one, since a moved route no longer has it.

### Keep in mind

- **Schemas are stricter about types.** With `transform: true` and `enableImplicitConversion`, Nest turns `"5"`
  into `5`. In zod only `z.coerce.number()` does.
- **Unknown fields are dropped**, as with `whitelist: true`. For `forbidNonWhitelisted: true` use
  `z.strictObject()`.
- **`@Exclude()` has no counterpart, and does not need one.** The `response` schema says what goes out, so a new
  column is hidden until someone adds it. In Nest it is the other way round.
- **An interceptor that wraps every answer**, such as `{ data: ... }`, has no single place in Hino. Return that
  shape from the handlers, with a small function, so that the types and the OpenAPI document have it too.
- **Paths are exact.** The Express adapter accepts `/users/` and `/USERS`, and Hino does not.
- **Text is `text/plain`** and not `text/html`.
- **The error shape differs.** [`renderProblem`](migrating.md#keep-the-shape-of-your-errors) keeps `statusCode`,
  `message` and `error`. In Nest, `message` of a failed validation is a list of texts; Hino has them in `errors`.
- **Request-scoped providers do not spread silently**: see [Dependency injection](dependency-injection.md) for
  what a singleton may inject.
- **Jobs of `@nestjs/bullmq`** stay in Redis when the consumer moves. See
  [Background work](migrating.md#background-work).

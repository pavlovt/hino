# Hino for agents

This page is for a coding agent, and for anyone who knows Nest well. Hino uses Nest's
names (`@Controller`, `@Injectable`, `@UseGuards`), so code written from Nest habit looks
right and fails. Each section below shows the code a Nest habit writes, what happens, and
the code to write. The errors quoted here are tested, so they are the ones you will see.

## The rules in short

1. No `@Body()`, `@Param()`, `@Query()` or `@Req()`. A route declares schemas, and the
   handler receives one `input` object and the Hono context: `create({ body }, c)`.
2. No constructor injection. Write `private users = inject(UserService)` as a field.
3. `inject()` works only while Hino creates a class: in a field or the constructor, never
   inside a method.
4. No `@Module`, `imports` or `exports`. `createApp({ controllers: [...] })` is the whole
   registration, and a class with `@Injectable()` provides itself.
5. No pipes and no class-validator DTOs. Validation is the route's schema (zod, Valibot,
   ArkType: any Standard Schema library).
6. No exception filters. Throw `NotFoundException` and the others; map your own error
   classes in `createApp({ mapError })`.
7. No interceptors. Use middleware: a Hono function, or a class with `use(c, next)`.
8. No `experimentalDecorators` and no `emitDecoratorMetadata` in `tsconfig.json`, and no
   `reflect-metadata`.
9. No `@ApiProperty()` DTOs. The OpenAPI document comes from the route's schemas.
10. No `helmet`, `app.enableCors()` or Passport. Hono has the middleware: see
    [Middleware](middleware.md). For `@nestjs/throttler`, `rateLimit()` from
    `hinojs/rate-limit`.
11. A handler that returns nothing answers `204`, not `200`.
12. Errors are `application/problem+json`, not `{ statusCode, message }`.

## Where to look

The guides and the examples are in the installed package, so they match the version in
use:

- `node_modules/hinojs/docs/`: one guide per feature. `llms.txt` there lists them.
- `node_modules/hinojs/examples/`: small apps for one feature each, and a few whole
  projects, all with tests. `examples/README.md` is an index by task, and each line under
  Examples in `llms.txt` names what the app uses. Copy from an example before writing from
  memory.

Where to go for common tasks:

| Task | Guide | Example |
| --- | --- | --- |
| Controller, status codes, redirects | [controllers](controllers.md) | `examples/controllers` |
| Validate the request and filter the response | [validation](validation.md) | `examples/validation` |
| Services, tokens, scopes | [dependency-injection](dependency-injection.md) | `examples/dependency-injection` |
| Sign in with a JWT | [auth](auth.md) | `examples/auth-jwt` |
| Sessions, API keys, two-factor | [brace-auth](brace-auth.md) | `examples/brace-auth` |
| Only the owner may see a record | [permissions](permissions.md) | `examples/permissions` |
| Database, transactions, pages | [repositories](repositories.md) | `examples/repository` |
| Errors of your own services | [errors](errors.md) | `examples/errors` |
| Work after the response, retries | [queues](queues.md) | `examples/queues` |
| Job and data stored together | [outbox](outbox.md) | `examples/outbox` |
| Upload and download files | [uploads](uploads.md) | `examples/uploads` |
| Live updates to a browser | [streaming](streaming.md) | `examples/streaming` |
| GraphQL, guards on a field | [graphql](graphql.md) | `examples/graphql` |
| Rate limit | [rate-limiting](rate-limiting.md) | `examples/rate-limiting` |
| Run on Cloudflare Workers | [cloudflare](cloudflare.md) | `examples/cloudflare` |
| Payment made once | [idempotency](idempotency.md) | `examples/idempotency` |
| Call another service: timeout, retry, circuit breaker | [resilience](resilience.md) | `examples/resilience` |
| Receive a webhook | [webhooks](webhooks.md) | `examples/webhooks` |
| Tools for an AI agent | [mcp](mcp.md) | `examples/mcp` |
| Test without a server | [testing](testing.md) | `examples/testing` |
| What to switch on before production | [security](security.md) | `examples/deployment` |
| A whole API project | [getting-started](getting-started.md) | `examples/shop` |
| A whole project with pages | [views](views.md) | `examples/helpdesk` |
| Pages with Next.js, SvelteKit, Nuxt or Angular | [web-frameworks](web-frameworks.md), then [nextjs](nextjs.md), [sveltekit](sveltekit.md), [nuxt](nuxt.md) or [angular](angular.md) | `integrations/`, in the repository only |
| A React, Vue or Angular front end that fetches in the browser | [re-runes](re-runes.md) | `integrations/`, in the repository only |

## Import paths

Everything is in the package `hinojs`, under these paths. Some need a package of their own
beside it, which the guide names.

| Import | What is there | Guide |
| --- | --- | --- |
| `hinojs` | `createApp`, controllers, `inject()`, guards, errors, configuration, logger | [getting-started](getting-started.md) |
| `hinojs/node` | `listen()` and `gracefulShutdown()` for Node, `serveApp()` for a built single-page app | [lifecycle](lifecycle.md), [deployment](deployment.md#a-single-page-app-beside-the-api) |
| `hinojs/testing` | `createTestApp()`, `createService()`, `connect()` | [testing](testing.md) |
| `hinojs/vite` | `decorators()`, for Vite and Vitest | [build-tools](build-tools.md) |
| `hinojs/tasks` | `runTask()` and `runCommands()` for scripts | [tasks](tasks.md) |
| `hinojs/auth` | `auth()`, `SignedIn`, `RolesGuard`, `definePermissions()` | [auth](auth.md), [permissions](permissions.md) |
| `hinojs/auth/jwt` | `jwtAuth()`, `jwtAuthenticator()` | [auth](auth.md) |
| `hinojs/better-auth` | `betterAuthPlugin()` | [better-auth](better-auth.md) |
| `hinojs/brace-auth` | `braceAuthPlugin()` | [brace-auth](brace-auth.md) |
| `hinojs/openapi` | `openapi()`, `@ApiOperation()` | [openapi](openapi.md) |
| `hinojs/client` | `createClient()`, `createGraphqlClient()`, `refusalOf()`, `refusalIn()` | [client](client.md) |
| `hinojs/client/manifest` | `createClientManifest()` | [client](client.md) |
| `hinojs/graphql` | `graphql()`, `@Resolver()`, `Subscriptions` | [graphql](graphql.md) |
| `hinojs/mcp` | `mcp()`, `@Tool()` | [mcp](mcp.md) |
| `hinojs/ws` | `sockets()`, `@Socket()` | [websockets](websockets.md) |
| `hinojs/webhooks` | `webhookSignature()` | [webhooks](webhooks.md) |
| `hinojs/braceml` | `braceml()`, pages with BraceML | [views](views.md) |
| `hinojs/i18n` | `defineMessages()`, `i18n()` | [i18n](i18n.md) |
| `hinojs/upload` | `uploadParts()` | [uploads](uploads.md) |
| `hinojs/storage` | `storage()`, `diskStorage()`, `memoryStorage()` | [storage](storage.md) |
| `hinojs/storage/s3` | `s3Storage()` | [storage](storage.md) |
| `hinojs/mail` | `mail()`, `Mailer` | [mail](mail.md) |
| `hinojs/mail/smtp` | `smtp()` | [mail](mail.md) |
| `hinojs/drizzle` | `defineDatabase()`, `databaseErrors()` for PostgreSQL | [repositories](repositories.md) |
| `hinojs/drizzle/sqlite` | the same for SQLite | [repositories](repositories.md) |
| `hinojs/drizzle/node-sqlite` | `nodeSqlite()`, the SQLite of Node | [database](database.md) |
| `hinojs/drizzle/zod` | `pageQuery()`, `pageOf()` | [repositories](repositories.md) |
| `hinojs/drizzle/factory` | `factory()` for rows of tests | [testing](testing.md) |
| `hinojs/postgres` | `databaseErrors()` for PostgreSQL without Drizzle: Kysely, `pg` | [Kysely, Prisma and MongoDB](orms.md) |
| `hinojs/outbox` | `outbox()`, jobs and events stored with the data | [outbox](outbox.md) |
| `hinojs/outbox/kysely` | `kyselyOutbox()`, the outbox with Kysely | [outbox](outbox.md#kysely-and-prisma) |
| `hinojs/outbox/prisma` | `prismaOutbox()`, the outbox with Prisma | [outbox](outbox.md#kysely-and-prisma) |
| `hinojs/outbox/sql` | `sqlOutbox()`, for any client of PostgreSQL | [outbox](outbox.md#another-client) |
| `hinojs/queue` | `queues()`, `createQueue()`, `@Consume()` | [queues](queues.md) |
| `hinojs/queue/bullmq` | `bullmq()`, queues in Redis | [queues](queues.md) |
| `hinojs/schedule` | `schedule()`, `@Cron()`, `@Interval()` | [jobs](jobs.md) |
| `hinojs/events` | `events()`, `@OnEvent()` | [events](events.md) |
| `hinojs/cache` | `cache()`, `Cache` | [cache](cache.md) |
| `hinojs/rate-limit` | `rateLimit()`, `@RateLimit()` | [rate-limiting](rate-limiting.md) |
| `hinojs/idempotency` | `idempotency()`, `@Idempotent()` | [idempotency](idempotency.md) |
| `hinojs/lock` | `locks()` | [locks](locks.md) |
| `hinojs/resilience` | `timeout()`, `retry()`, `circuitBreaker()` | [resilience](resilience.md) |
| `hinojs/loader` | `defineLoader()` | [batching](batching.md) |
| `hinojs/otel` | `otel()`, traces and metrics | [opentelemetry](opentelemetry.md) |
| `hinojs/cloudflare` | `createWorker()` | [cloudflare](cloudflare.md) |
| `hinojs/cloudflare/objects` | the Durable Objects of Hino | [cloudflare](cloudflare.md) |

## Request data: `@Body()`, `@Param()`, `@Query()`

```ts no-check
// Nest
@Post(':id/notes')
create(@Param('id', ParseIntPipe) id: number, @Body() dto: CreateNoteDto) {}
```

What happens: it does not compile. Hino exports no `Body` or `Param`
(`Module '"hinojs"' has no exported member 'Body'`), and standard decorators do not allow a
decorator on a parameter (`TS1206: Decorators are not valid here`). A handler with Nest's
positional arguments, `create(id: number, dto: CreateNoteDto)`, does not compile either:
the route decorator rejects it.

```ts
import { Controller, type Input, Post } from 'hinojs'
import type { Context } from 'hono'
import { z } from 'zod'

const createNote = {
  params: z.object({ id: z.coerce.number() }), // ParseIntPipe is z.coerce.number()
  body: z.object({ text: z.string().min(1) }), // the DTO is a schema
}

@Controller('users')
class NoteController {
  @Post(':id/notes', createNote)
  create({ params, body }: Input<typeof createNote>, c: Context) {
    return { userId: params.id, text: body.text, agent: c.req.header('user-agent') }
  }
}
```

`params`, `query`, `headers` and `body` are the validated values, with the schemas' types.
The second argument is the Hono context, for everything else about the request. See
[Validation and contracts](validation.md) and `examples/validation`.

## Constructor injection

```ts no-check
// Nest
@Controller('users')
class UserController {
  constructor(private readonly users: UserService) {}
}
```

What happens: the app does not start.

```
hino: the constructor of UserController takes parameters, and hino passes none. Hino does
not inject through the constructor: write each dependency as a field,
`private users = inject(UserService)`. For a class that needs real arguments, use
`{ provide, useFactory }`.
```

```ts
@Controller('users')
class UserController {
  private users = inject(UserService)
}
```

`@Inject(TOKEN)` on a parameter becomes `inject(TOKEN)`, and `@Optional()` becomes
`inject(TOKEN, { optional: true })`. See [Dependency injection](dependency-injection.md)
and `examples/dependency-injection`.

## `inject()` inside a method

```ts no-check
@Get()
list() {
  return inject(UserService).all() // wrong: a handler is not an injection context
}
```

What happens: the request answers `500`, and the log has:

```
hino: inject() was called outside an injection context. It works while hino creates a
class: in a field initialiser (`private users = inject(UserService)`), in the constructor,
or in a useFactory function. It does not work inside a method or a handler: keep the field
and use it there. For a request-scoped provider in a handler, use `app.resolve(Token, c)`.
```

```ts
@Controller('users')
class UserController {
  private users = inject(UserService)

  @Get()
  list() {
    return this.users.all()
  }
}
```

## A service without `@Injectable()`

```ts no-check
class UserService {} // wrong: nothing tells Hino it may create this class
```

What happens: the app does not start.

```
hino: no provider for UserService (needed by UserController). Add @Injectable() to the
class UserService, or give a replacement in `providers`. There are no modules: a decorated
class provides itself.
```

```ts
@Injectable()
class UserService {}
```

## `@Module`

```ts no-check
// Nest
@Module({ imports: [DatabaseModule], controllers: [UserController], providers: [UserService] })
class UserModule {}
```

What happens: it does not compile, because Hino exports no `Module`. There is nothing to
replace it with: list the controllers, and every `@Injectable()` class they inject is found
by itself.

```ts
const app = await createApp({
  controllers: [UserController, OrderController],
})
```

`providers` in `createApp` is only for values, factories, replacements, and classes that
nothing injects (a job, an event listener, a queue consumer). Two mistakes here have errors
of their own:

```
hino: UserController has @Controller() but is listed in `providers`. List it in
`controllers`: that is what registers its routes. There are no modules.

hino: UserService is listed in `controllers` but has no @Controller() decorator.
```

A dynamic module (`ConfigModule.forRoot()`, `TypeOrmModule.forFeature()`) becomes a plugin
or a provider: `plugins: [schedule(), events(), openapi({ info })]`,
`providers: [{ provide: DB, useFactory: () => connect() }]`.

## Exception filters

```ts no-check
// Nest
@Catch(UserNotFound)
class UserNotFoundFilter implements ExceptionFilter {
  catch(error: UserNotFound, host: ArgumentsHost) {
    host.switchToHttp().getResponse().status(404).json({ statusCode: 404, message: error.message })
  }
}
```

What happens: it does not compile. Hino exports no `Catch`, `ExceptionFilter` or
`UseFilters`.

```ts
class UserNotFound extends Error {}

const app = await createApp({
  controllers,
  mapError(error) {
    if (error instanceof UserNotFound) return new NotFoundException(error.message)
  },
})
```

An exception that is already an `HttpException` needs nothing: throw it from a handler, a
service or a guard. The body is a problem document,
`{ "type": "about:blank", "title": "Not Found", "status": 404, "detail": "..." }`, so a
test that expects Nest's `{ statusCode, message }` is wrong. See [Errors](errors.md) and
`examples/errors`.

## Interceptors, and middleware configured in a module

```ts no-check
// Nest
@Injectable()
class TimingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const started = Date.now()
    return next.handle().pipe(tap(() => console.log(Date.now() - started)))
  }
}
```

What happens: it does not compile. Hino exports no `NestInterceptor`, `CallHandler` or
`UseInterceptors`, and nothing in Hino uses RxJS.

```ts
import type { Context, Next } from 'hono'

@Injectable()
class Timing implements Middleware {
  private logger = inject(Logger)

  async use(c: Context, next: Next) {
    const started = Date.now()
    await next()
    this.logger.info('request', { path: c.req.path, ms: Date.now() - started })
  }
}

@Controller('reports')
@Use(Timing)
class ReportController {}
```

To change what a handler returns, use the route's `response` schema, which also removes
fields that are not in it (`ClassSerializerInterceptor`). See [Middleware](middleware.md)
and `examples/middleware`.

## `request.user`

```ts no-check
// Nest
@Get('me')
me(@Req() request: Request) {
  return request.user
}
```

```ts
import type { Context } from 'hono'

interface User {
  id: number
}
const CurrentUser = createContextKey<User>('user')

class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    CurrentUser.set(context.c, { id: 1 }) // the user the token belongs to
    return true
  }
}

@Controller('account')
@UseGuards(AuthGuard)
class AccountController {
  @Get('me')
  me(_input: Input, c: Context) {
    return CurrentUser.get(c)
  }
}
```

For sign-in there is no Passport, `JwtModule`, strategy class or `AuthGuard('jwt')`.
`hinojs/auth` has the guards `SignedIn` and `RolesGuard`, and `callerKey<User>()` is the typed
`request.user`. `jwtAuth()` of `hinojs/auth/jwt` checks tokens, and `sign()` of `hono/jwt`
issues them in your login route:

```ts
const app = await createApp({
  controllers,
  plugins: [jwtAuth<Claims>({ secret: () => inject(Env).JWT_SECRET, alg: 'HS256' })],
  guards: [SignedIn],
})
```

For rules finer than roles there is no `PoliciesGuard`: `export const { Permission, Access, decide } =
definePermissions<{ order: { actions: 'read' | 'update'; subject: Order } }>()` gives a typed
`@Permission('order', 'update')`, which brings its own guard. **It asks about some order, not about
this one.** A route that takes the id of a record also asks in the handler, after loading it: `const may
= await this.access.of(c)`, then `may.require('order', 'update', order)`, with `private access =
inject(Access)`. Both ask the `permissions` option of the auth plugin: `permissions: () => (user) =>
decide((need) => user.role === 'admin' || ((need.action === 'read' || need.action === 'update') &&
(need.subject === undefined || need.subject.owner === user.id)))`. Name the actions that are allowed: without
them the owner may do every one that is added later. See [Permissions](permissions.md) and `examples/permissions`.

For two kinds of credentials, `firstOf(apiKeys, jwtAuthenticator({ … }))` is the
`authenticator` of `auth()`; `betterAuthPlugin()` and `braceAuthPlugin()` take
`authenticator: (own) => firstOf(jwtAuthenticator({ … }), own)`.

In a test, `signedInAs(user)` in `overrides` is the caller, with no token. Hino stores no
users: for sign-up, passwords and sessions use better-auth with `betterAuthPlugin()` of
`hinojs/better-auth`, which is the authenticator for the same two guards
([Sign-in with better-auth](better-auth.md), `examples/better-auth`). See
[Authentication](auth.md) and `examples/auth-jwt`.

## `experimentalDecorators` in `tsconfig.json`

```json
{ "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true } }
```

What happens: every decorator is a compile error
(`TS1238: Unable to resolve signature of class decorator when called as an expression`).
With a tool that does not type-check (esbuild, SWC, tsx), the app fails when it loads:

```
hino: a decorator was called without standard decorator metadata. Hino uses standard
decorators, not the legacy ones that Nest uses: remove `experimentalDecorators` and
`emitDecoratorMetadata` from tsconfig.json, and import 'hinojs' before the decorated class is
defined. With Vite or Vitest, add the `decorators()` plugin from hinojs/vite.
```

Remove both options, and do not install or import `reflect-metadata`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023", "ESNext.Decorators"],
    "module": "NodeNext",
    "strict": true
  }
}
```

See [Build tools](build-tools.md) for esbuild, SWC and Vitest.

## DTO classes for OpenAPI

```ts no-check
// Nest
class CreateUserDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsEmail()
  email: string
}
```

What happens: it does not compile. Hino has no `ApiProperty` and uses no class-validator.
The schema that validates the request is also what the document is built from:

```ts
import { ApiOperation, openapi } from 'hinojs/openapi'

const User = z.object({ id: z.number(), email: z.email() })
const createUser = {
  body: z.object({ email: z.email().meta({ example: 'ada@example.com' }) }),
  response: User,
}

@Controller('users')
class UserController {
  @Post('', createUser)
  @ApiOperation({ summary: 'Create a user' })
  create({ body }: Input<typeof createUser>) {
    return { id: 1, email: body.email }
  }
}

const app = await createApp({
  controllers: [UserController],
  plugins: [openapi({ info: { title: 'Users', version: '1.0.0' } })],
})
```

`@ApiTags`, `@ApiOperation`, `@ApiResponse` and `@ApiSecurity` exist, in `hinojs/openapi`,
for what a schema cannot say. See [OpenAPI](openapi.md) and `examples/openapi`.

## The database: `TypeOrmModule`, `@InjectRepository()`

```ts no-check
// Nest
@Module({ imports: [TypeOrmModule.forFeature([User])], providers: [UserService] })
class UserModule {}

@Injectable()
class UserService {
  constructor(@InjectRepository(User) private users: Repository<User>) {}
}
```

What happens: it does not compile, and there is no `hinojs/typeorm` to import in its place.
Do not write a database module, and do not register a table anywhere. The database is one
provider, a class of about fifteen lines that holds the connection, and a service takes it
with `inject()`:

```ts
@Injectable()
class UserService {
  private db = inject(Database).db

  all() {
    return this.db.select().from(users)
  }
}
```

`Database`, the tables in `schema.ts`, route schemas made from the tables, migrations with
Drizzle Kit and tests on an in-memory PostgreSQL are in [Database](database.md) and
`examples/drizzle`. An application on Kysely, Prisma or MongoDB has the same provider:
[Kysely, Prisma and MongoDB](orms.md).

For the methods a Nest repository has, a service extends a base class for its table. It
comes from `defineDatabase()` in the application's own `database.ts`, not from a
decorator, and still nothing is registered:

```ts
@Injectable()
class UserService extends Repository('users') {
  byEmail(email: string) {
    return this.findFirst({ where: { email } })
  }
}
```

It has `findMany`, `getById`, `insert`, `update`, `paginate` and `transaction`, which
reaches every repository without a `manager` or `tx` argument. See
[Repositories](repositories.md) and `examples/repository`.

TypeORM's `@VersionColumn()` is `Repository('users', { version: 'version' })` with
`update(id, patch, { version })`, and `setLock('pessimistic_write')` is
`getById(id, { lock: 'update' })` inside `transaction()`. A retry loop around a
transaction is `transaction(fn, { retry: 3 })`. See [Concurrency](concurrency.md).

## WebSockets: `@WebSocketGateway()`

```ts no-check
// Nest
@WebSocketGateway()
export class ChatGateway {
  @WebSocketServer() server: Server

  @SubscribeMessage('say')
  say(@MessageBody() dto: SayDto, @ConnectedSocket() client: Socket) {
    this.server.to('lobby').emit('said', dto)
  }
}
```

What happens: it does not compile, and Hino has no gateway class. A socket is a route of a
controller. Its method runs once for each connection, behind the guards, and returns one handler for
each event of `receive`:

```ts
import { Controller, type Input } from 'hinojs'
import { type Connection, type Handlers, Socket } from 'hinojs/ws'
import { z } from 'zod'

const chat = {
  receive: { say: z.object({ text: z.string().max(500) }) }, // the DTO is a schema
  send: { said: z.object({ text: z.string() }) },
}

@Controller('chat')
class ChatController {
  @Socket('', chat)
  open(_input: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
    // handleConnection is this body, and handleDisconnect is socket.onClose()
    socket.join('lobby')
    return { say: ({ text }) => socket.room('lobby').send('said', { text }) }
  }
}
```

- Add `sockets({ caller })` of `hinojs/ws` to `plugins`, and the package `ws`. Without the plugin the
  app does not start.
- Write the return type `Handlers<typeof chat>`: without it the handlers' arguments have no type.
- The guards run once, for the upgrade, and not for each message. Where a user is signed out, call
  `inject(Sockets).disconnect(id)`.
- It is not Socket.IO: no `emit`, no acknowledgements, and a Socket.IO client cannot connect. Use the
  [typed client](websockets.md#the-client) or a plain `WebSocket`.
- In a test, `connect(app, '/chat')` of `hinojs/testing`.

See [WebSockets](websockets.md) and `examples/websockets`.

## GraphQL: `@Args()`, `@Context()`, `@Parent()`

```ts no-check
// Nest
@Resolver(() => Book)
class BookResolver {
  @Query(() => [Book])
  books(@Args('first') first: number, @Context() context: any) {}

  @ResolveField(() => Author)
  author(@Parent() book: Book) {}
}
```

What happens: it does not compile. `@Resolver()`, `@Query()` and `@ResolveField()` of `hinojs/graphql` take a
name and not a function, and there are no decorators on parameters. The classes do not make the schema either:
it is text for `buildSchema`, or a `GraphQLSchema`.

```ts
import { Query, ResolveField, Resolver } from 'hinojs/graphql'

@Resolver('Book')
class BookResolvers {
  private library = inject(Library)

  @Query() // (args, c, info)
  books(args: { first: number }, c: Context) {
    return this.library.page(args.first)
  }

  @ResolveField() // (parent, args, c, info): the object first, also when the arguments are not needed
  author(book: Book, _args: unknown, c: Context) {
    return this.library.authorOf(book, c)
  }
}
```

The class goes into `resolvers` of `graphql()`. A guard on a field runs once for a request, not for each row, and
does not get the arguments. In a mutation it runs again for each field of `Mutation`. See [GraphQL](graphql.md#guards-on-a-field) and `examples/graphql`.

## Other Nest packages

| Nest | Hino |
|---|---|
| `ConfigModule`, `ConfigService.get('PORT')` | `createConfig(schema)`, then `inject(Env).PORT` ([Configuration](configuration.md)) |
| `Test.createTestingModule().overrideProvider()` | `createTestApp({ controllers, overrides })` from `hinojs/testing`, or `createService(UserService, { overrides })` for one service without an app, `await startService(UserService, { overrides })` when it has async factories or lifecycle hooks ([Testing](testing.md)) |
| `@nestjs/schedule`, `ScheduleModule.forRoot()` | `@Cron()`, `@Interval()`, `@Timeout()` and the `schedule()` plugin from `hinojs/schedule` ([Scheduled jobs](jobs.md)) |
| `@nestjs/event-emitter` | `createEvent()`, `@OnEvent()` and the `events()` plugin from `hinojs/events` ([Events](events.md)) |
| `@nestjs/bullmq`, `@Processor()` | `createQueue()`, `@Consume()` and the `queues()` plugin from `hinojs/queue` ([Queues](queues.md)) |
| `createApplicationContext()`, `nest-commander`, `@Command()`, the Nest REPL | `runTask()`, `runCommands()`, `command()` and `consoleCommand` from `hinojs/tasks`; do not call `createApp` and `process.exit` in a script of your own ([Tasks](tasks.md)) |
| `queue.add()` after `dataSource.transaction()`, an outbox entity with a cron job | `outbox.add(queue, payload)`, `outbox.emit(event, payload)` inside `this.transaction()`, with `private outbox = inject(Outbox)` and the plugin `outbox({ database: Database, table })` from `hinojs/outbox`. Outside a transaction it rejects. A message may come twice, with the same `job.id` ([Outbox](outbox.md)) |
| a Redis lock around a `@Cron()` method, `@nestjs/microservices` with the Redis transport for events | `@Cron(expression, { lock: true })` with `redisLock(redis)`, or `lock: 'exclusive'` with the `locks()` plugin too when a run may take longer than the period, and `EventBus.broadcast()` with `redisTransport(redis)` ([More than one instance](instances.md)) |
| `@nestjs/typeorm`, `@nestjs/mongoose`, a Prisma module | one provider that holds the connection ([Database](database.md); [Kysely, Prisma and MongoDB](orms.md)). No TypeORM entities in the Hino package: they need `experimentalDecorators` ([Coming from Nest](coming-from-nest.md#typeorm-while-both-apps-run)) |
| `@nestjs/swagger` | the `openapi()` plugin from `hinojs/openapi` ([OpenAPI](openapi.md)) |
| `@nestjs/terminus` | a `checkHealth()` method on a provider, and `health: { live, ready }` ([Lifecycle](lifecycle.md)) |
| `new Logger(MyService.name)`, `nestjs-pino` | `inject(Logger).child({ part: 'my-service' })`, `logger.forRequest(c)`, `createApp({ accessLog: true })` ([Lifecycle](lifecycle.md#logging)) |
| `nestjs-otel`, `@Span()`, `@opentelemetry/instrumentation-nestjs-core` | the `otel()` plugin from `hinojs/otel`, and `tracer.startActiveSpan()` of `@opentelemetry/api` for a span of your own ([OpenTelemetry](opentelemetry.md)) |
| `@Render('index')` with `app.setViewEngine('hbs')` and `app.setBaseViewsDir()` | `@Render('index')` and the `braceml({ views })` plugin from `hinojs/braceml`; the views are BraceML files ([Views](views.md)) |
| an MCP server module, or a second set of handlers for an agent | `@Tool()`, `@Resource()` or `@Prompt()` on the route and the `mcp()` plugin from `hinojs/mcp` ([MCP](mcp.md)) |
| a list of recent events in the service, to send again after a reconnect | `EventLog`: `yield*` of `log.read(headers['last-event-id'], signal)` in an `@Sse()` route, and `EventLogs` for one of each user or tenant ([Streaming](streaming.md#resuming-after-a-lost-connection)) |
| `typeorm-extension` factories, or `insert` helpers written for each test | `factory()`, `assertRow()` and `assertNoRow()` from `hinojs/drizzle/factory` ([Testing](testing.md#rows-for-a-test)) |
| `@Sse()` that returns an Observable | `@Sse()` on an async generator ([Streaming](streaming.md)) |
| a first event sent only so that the client connects, or to keep a stream open | `yield ssePing`: no client gets an event for it ([Streaming](streaming.md#a-stream-that-begins-quietly)) |
| `@nestjs/websockets`, `@nestjs/platform-ws`, `@nestjs/platform-socket.io`, `RedisIoAdapter` | `@Socket()` and the `sockets({ caller, transport: redisTransport(redis, { channel: 'shop:sockets' }) })` plugin from `hinojs/ws` ([WebSockets](websockets.md)) |
| `NestFactory.create(AppModule)`, `app.listen(3000)` | `createApp({ controllers })`, `listen(app, { port: 3000 })` from `hinojs/node` |
| `helmet`, `app.enableCors()`, `compression` | Hono middleware ([Middleware](middleware.md)) |
| `ThrottlerModule.forRoot()` with `ThrottlerGuard`, `@Throttle()`, `@SkipThrottle()`, `getTracker()` | the `rateLimit({ limit, window, key })` plugin, `@RateLimit({ limit, window })` and `@RateLimit(false)` from `hinojs/rate-limit` ([Rate limiting](rate-limiting.md)) |
| `CacheModule.register()`, `@Inject(CACHE_MANAGER)`, `CacheInterceptor`, `@CacheKey()`, `@CacheTTL()` | the `cache()` plugin of `hinojs/cache`, then `inject(Cache)` in the service: `cache.getOrSet(key, load, { ttl: 60_000, tags })`, `ttl` in milliseconds. No route's response is cached ([Cache](cache.md)) |
| `MailerModule`, `MailerService.sendMail()` | `plugins: [queues(), mail({ transport: smtp({ url }), from })]` of `hinojs/mail` and `hinojs/mail/smtp`, then `inject(Mailer).send({ to, subject, text })`, which queues; `sendNow()` sends at once ([Mail](mail.md)) |
| `nestjs-i18n`, `I18nService`, `@I18nLang()` | `defineMessages('en', en, { de })` and `plugins: [i18n(messages)]` of `hinojs/i18n`, then `messages.current().t(key, params)` in a request, `messages.translator(language)` elsewhere ([Translations](i18n.md)) |
| `redlock`, `nestjs-redlock`, `@Redlock()` around a method | the `locks({ store: redisStore(redis) })` plugin and `inject(Locks).run(name, work, { wait, signal })` from `hinojs/lock` ([Locks](locks.md)) |
| `@nestjs/resilience`, `cockatiel`, `opossum`, `p-retry`, `retry()` and `timeout()` of RxJS on an `HttpService` | `timeout(ms, call)`, `retry(call, { safe: true })` or `{ idempotencyKey }`, and `circuitBreaker(name).run(call)` from `hinojs/resilience`: functions around one call, no decorators. `mapError: resilienceErrors()` ([Retries, timeouts and circuit breakers](resilience.md)) |
| an interceptor that keeps responses by `Idempotency-Key` | `@Idempotent()` on the route and the `idempotency({ caller, store })` plugin from `hinojs/idempotency` ([Idempotency keys](idempotency.md)) |
| `app.set('trust proxy', 1)`, `req.ip` | `createApp({ trustProxy: 1 })`, `clientAddress(c)` ([Rate limiting](rate-limiting.md#the-clients-address)) |
| a dynamic module (`forRoot()`), `DiscoveryService`, `OnModuleInit` in a library | a plugin: an object with `providers`, `controllers`, `setup`, `start`, `stop` ([Writing a plugin](plugins.md)) |
| several `@Catch()` filters | `mapError: [a, b]`, and a plugin's own `mapError` ([Errors](errors.md#errors-of-your-own)) |
| `new DataLoader(keys => ...)` in a request-scoped provider or in `context` | a class that extends `Loader` of `hinojs/loader`, with `@Injectable({ scope: Scope.REQUEST })`; `load()` returns a `Map`, not an array ([Batching](batching.md)) |
| `forwardRef(() => OrderService)`, `ModuleRef.get()` for a cycle | `private orders = inject.lazy(OrderService)`, then `this.orders()` ([Dependency injection](dependency-injection.md#two-services-that-need-each-other)) |
| a `useFactory` with `inject: [A, B, C]` to build a list, `DiscoveryService` | `{ provide: Token, useClass: A, multi: true }` and `injectAll(Token)` ([Dependency injection](dependency-injection.md#lists-of-providers)) |
| `app.enableVersioning()`, `@Version('2')` | `createApp({ versioning })`, and the same decorators ([Controllers](controllers.md#api-versions)) |
| `cookie-parser`, `request.cookies` | a `cookies` schema, or `input.cookies` ([Validation](validation.md#cookies)) |
| `@Res() res`, then `res.status(202).json(value)` | `return reply(202, value)` ([Validation](validation.md#more-than-one-response)) |
| `app.useBodyParser('json', { limit })` | `createApp({ bodyLimit })`, `@BodyLimit()`; 1 MiB by default ([Validation](validation.md#body-size)) |
| `FileInterceptor('avatar')`, `FilesInterceptor()`, `@UploadedFile()`, `ParseFilePipe`, `MaxFileSizeValidator` | `body: z.object({ avatar: z.file().max(bytes).mime([...]) })` and `@BodyLimit()` ([Uploads](uploads.md)) |
| multer with `diskStorage` or a storage engine | `for await (const part of uploadParts(c, { maxFileSize }))` from `hinojs/upload`, on a route without a `body` schema ([Uploads](uploads.md#large-files)) |
| `StreamableFile`, an S3 client wrapped in a module (`S3Module`, `@InjectS3()`) | `plugins: [storage({ adapter: s3Storage(…) })]` and `inject(Storage)` of `hinojs/storage`: `put(key, stream)`, `get(key)` (or `undefined`), `signDownload`, `signUpload`. Make the key in the application, not from a file name ([File storage](storage.md)) |
| `NestFactory.create(AppModule, { rawBody: true })` and a guard that checks `req.rawBody` | `@UseGuards(webhookSignature({ secret: () => inject(Env).SECRET, scheme: 'stripe', once: () => redisStore(inject(REDIS)) }))` of `hinojs/webhooks` (`once` runs each delivery once), with `@Public()` on a route without a login; the route keeps its `body` schema. `rawBody(c)` gives the bytes, with `@Use(keepRawBody)` on a route that has a `body` schema and no such guard ([Webhooks received](webhooks.md)) |

## Not there

Modules, dynamic modules, pipes, interceptors, exception-filter classes, parameter
decorators, gateway classes, Socket.IO, microservice transports and the CLI are not part of Hino.
Do not import them and do not write a replacement for them: the sections above say what
does the job. [Coming from Nest](coming-from-nest.md) has the same differences as a short
reference.

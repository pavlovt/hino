# Plan a migration

You do not have to rewrite an API to move it to Hino. The old app and the new one can run in one
process, on one port, while routes move over one group at a time. This page is the plan that is the
same for every framework. Then read the page about yours:

- [From NestJS](coming-from-nest.md)
- [From Express](coming-from-express.md)
- [From Fastify](coming-from-fastify.md)
- [From Hono](coming-from-hono.md), which needs no second app: Hino is added to the one you have

## Is it worth it

Hino gives an app controllers, dependency injection, contracts for its routes, guards and a clean
shutdown. Move when you miss those, or when you write them by hand. Speed alone is seldom a reason:
the database usually takes most of the time of a request. [Benchmarks](benchmarks.md) has the numbers.

Two things to know before you start:

- Hino is before 1.0. A minor version may break something, and the changelog says what.
  [Stability](stability.md) says which entries are experimental, and how a name is retired.
- [What Hino does not have](comparison.md#what-hino-does-not-have) lists what is missing. Look there for
  what your app needs, such as microservice transports or Socket.IO, before you move the first route.

## The steps

1. **Write tests against the old app over HTTP.** Record the status, the body and the headers that
   clients use, for each route. The same tests then run against the new route. This is the step that
   finds the differences below.
2. **Bring Node and TypeScript up to date.** Hino needs Node 22.12 or later, Hono 5 and standard
   decorators. See [Build tools](build-tools.md).
3. **Run both apps on one server**, with no route moved yet, and put that in production.
4. **Move what the routes share**: configuration, the database connection, and who the caller is.
5. **Move one group of routes at a time**, the simplest first. Its tests must pass before the next.
6. **Move the background work last**: jobs, queues and schedules. See [below](#background-work).
7. **Remove the old app** and start the new one with `listen()`.

## Both apps on one server

A Node server calls one function for each request, so that function can choose the app. This works for
Express, Fastify and Nest, and `oldApp` is the only thing that differs:

```ts no-check
// main.ts
import { createServer } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { gracefulShutdown } from 'hinojs/node'
import { buildApp } from './app.js' // Hino
import { oldApp } from './old/app.js' // a (request, response) function

/** The paths that Hino answers. Add one here when its routes have moved. */
const MOVED = ['/users', '/orders']

const app = await buildApp()
const hino = getRequestListener(app.fetch)

const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', 'http://localhost').pathname
  const moved = MOVED.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
  if (moved) hino(request, response)
  else oldApp(request, response)
})

gracefulShutdown(app, server)
server.listen(3000)
```

Why the choice is made here and not inside the old app:

- **The body is still unread.** `express.json()` and Fastify's parser read the body, and a request
  whose body has been read cannot be passed on.
- **The middleware of the old app does not run for moved routes.** Whatever it did for them, such as
  CORS, a session or a log line, has to be in Hino as well.
- **Undoing a move is one line.** Take the path out of `MOVED`, and the old route answers again. So keep
  the old code of a route until the new one has been in production for a while.

`gracefulShutdown()` closes the server and the Hino app. Close the old app's connections too, for example
in a provider with [`onApplicationShutdown()`](lifecycle.md).

If the old app is not written for Node, or you want to deploy the two apart, let a reverse proxy or the
load balancer choose by path. The rest of this page is the same.

## What changes for your clients

These are the differences that a client can notice. Each was tried with Express 5.3, Fastify 5.12 and
NestJS 12.7, with their default settings.

| | Express | Fastify | NestJS (Express adapter) | Hono 5 | Hino |
|---|---|---|---|---|---|
| Status of a `POST` that returns an object | 200 | 200 | 201 | 200 | **201** |
| A handler that returns nothing | the handler has to answer | 200, empty | 200, empty | the handler has to answer | **204** |
| A string | `text/html` | `text/plain` | `text/html` | what the helper says | **`text/plain`** |
| `/users/` for the route `/users` | matches | 404 | matches | 404 | **404** |
| `/USERS` for the route `/users` | matches | 404 | matches | 404 | **404** |
| `ETag` | added | no | added | no | **no** |
| Error body | HTML | JSON | JSON | text | **`application/problem+json`** |
| The message of an unknown error | sent, unless `NODE_ENV` is `production` | sent | hidden | hidden | **hidden** |

How to keep the old behaviour where a client depends on it:

- **Status:** `@HttpCode(200)` on the route.
- **HTML from a string:** `return c.html(text)`, or [views](views.md).
- **`ETag`:** `etag()` from `hono/etag` with `@Use()`.
- **A slash at the end:** `trimTrailingSlash()` from `hono/trailing-slash` in `createApp({ middleware })`
  redirects a `GET` to the path without it. Clients that send other methods must use the exact path.
- **Case:** paths have a case in Hino. Look in your access log for clients that write another one.

### Keep the shape of your errors

Clients often read a field of the error body. `renderProblem` gives every error of Hino the shape they
know, and you can remove it when they have moved to problem documents:

```ts
const app = await createApp({
  controllers: [UserController],
  // The shape of NestJS and Fastify.
  renderProblem(problem, c) {
    return c.json(
      { statusCode: problem.status, error: problem.title, message: problem.detail ?? problem.title },
      problem.status as 400,
    )
  },
})
```

See [Errors](errors.md#another-shape-than-a-problem-document).

### Keep users signed in

A user should not have to sign in again because a route has moved. Both apps must accept the same
credentials for as long as they run together:

- **JSON Web Tokens:** give [`jwtAuth()`](auth.md) the same key, algorithm, issuer and audience.
- **Sessions in a store:** write [an authenticator](auth.md#your-own-authenticator) that reads the same
  cookie and the same store. Let only one of the apps create and extend sessions.
- **A sign-in service:** leave its routes in the old app until the end.

Then compare who may do what. In Hino a guard on the app protects every route, and `requireGuards: true`
stops the start when a route has no guard and is not marked `@Public()`. It is the quickest way to find a
route whose check was in a middleware that you did not move. See [Guards](guards.md).

## The database

- **One app owns the migrations.** Two tools that both think they own the schema will undo each other's
  changes. Change over once, when the last table has moved: `drizzle-kit pull` writes the Drizzle schema of
  a database that exists.
- **Count the connections.** Two apps are two pools. Together they must stay below the limit of the
  database. If both use the same driver, give both the same pool.
- **A transaction cannot cross the two apps.** Move together what is written together.
- **Keep your data layer if you like it.** A database is one provider in Hino, and Prisma, Kysely, Mongoose
  or plain `pg` can be behind it. See [Kysely, Prisma and MongoDB](orms.md). TypeORM's entities with decorators
  cannot be compiled with Hino: see [Coming from Nest](coming-from-nest.md#typeorm-while-both-apps-run).

## Background work

A job that runs in both apps runs twice. So move each schedule and each queue consumer in one deployment
that turns it off in the old app and on in the new one:

- **Schedules:** take the old one out in the same change. During a rolling deployment both versions run for
  a moment, so a job that must not run twice needs a [lock](locks.md).
- **Queues:** the payload of a waiting job was written by the old app. Accept that shape until the queue is
  empty, or give the new consumer a queue of its own and let the old one run dry.

## Before you remove the old app

- [ ] `MOVED` holds every path, and the old app's log shows no request.
- [ ] The tests of step 1 pass against Hino alone.
- [ ] `requireGuards: true` is set, and the list of `@Public()` routes is what you expect.
- [ ] CORS, security headers, body limits and rate limits are set in Hino.
- [ ] [`trustProxy`](rate-limiting.md#the-clients-address) is set, if you are behind a proxy.
- [ ] The probes of the platform ask Hino's [health endpoint](lifecycle.md).
- [ ] Logs and traces reach the same place, with the names your dashboards use.

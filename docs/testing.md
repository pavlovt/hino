# Testing

## Requests without a server

`createTestApp` is `createApp` with logging off and an `overrides` list that wins over
every other provider. `app.request()` sends a request straight to the app.

```ts
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('invites a user', async () => {
  const sent: string[] = []
  const app = await createTestApp({
    controllers: [InviteController],
    overrides: [
      { provide: Mailer, useValue: { send: (to: string) => sent.push(to) } },
      { provide: Env, useValue: { REGION: 'test' } },
      { provide: CLOCK, useValue: () => 0 },
    ],
  })

  const response = await app.request('/invites', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'ada@example.com' }),
  })

  expect(response.status).toBe(201)
  expect(sent).toEqual(['ada@example.com'])
  await app.close()
})
```

Anything can be replaced: classes, tokens and configuration. The real `Mailer` is never
created.

## A signed-in caller

With [`hinojs/auth`](auth.md), `signedInAs()` puts a caller in the place of the
authenticator, so a test of a guarded route signs no token:

```ts
const app = await createTestApp({ ...options, overrides: [signedInAs({ id: 1, roles: ['admin'] })] })
expect((await app.request('/audit')).status).toBe(200)
```

Give it the app's `guards` as well, best by spreading the same `options`: a controller with `@Roles()` and no
guard that reads them does not start, in a test either.

`signedInAs(null)` is nobody, and a function of the request chooses a caller for each
request. See [Authentication](auth.md#tests).

## Jobs and events of a transaction

With the [outbox](outbox.md#testing), `testOutbox()` in `overrides` keeps what would be sent, and
`app.get(Outbox).messages()` returns it.

## A WebSocket

`connect()` opens a [`@Socket()`](websockets.md) route without a server:

```ts
import { connect } from 'hinojs/testing'

const socket = await connect(app, '/chat/lobby', { headers: { authorization: 'Bearer ada' } })
socket.send('say', { text: 'Hello' })
expect((await socket.next('said')).data).toMatchObject({ text: 'Hello' })
```

An upgrade that is refused rejects with `SocketRefused`, which has the `status`. See
[WebSockets](websockets.md#tests).

## One service

A class with `inject()` fields cannot be made with `new UserService(fakeDb)`.
`createService()` is that call: it makes the service with fakes for what it injects, and
nothing else.

```ts
import { createService } from 'hinojs/testing'

const users = createService(UserService, {
  overrides: [{ provide: Database, useValue: fakeDb }],
})
expect(await users.find(1)).toEqual({ id: 1, name: 'Ada' })
```

What the service injects and no override replaces is the real provider, made the same way.
There is no app: no routes, no plugins, and `onApplicationBootstrap()` is not called. The
logger is silent. Every call makes a new service, so tests share nothing.

It does not wait for anything, so a provider with an async factory needs an app, and so
does a service that the lifecycle hooks or a plugin are part of:

```ts
const app = await createTestApp({
  providers: [UserService],
  overrides: [{ provide: Database, useValue: fakeDb }],
})
const users = app.get(UserService)
```

## Rows for a test

`hinojs/drizzle/factory` makes rows from a Drizzle table and looks them up. It is a module of
its own, so `hinojs/testing` needs no Drizzle.

```ts no-check
import { assertNoRow, assertRow, factory } from 'hinojs/drizzle/factory'
import { Database } from '../src/database.js'
import { users } from '../src/schema.js'

const userFactory = factory(users, (n) => ({
  email: `user${n}@example.com`,
  name: `User ${n}`,
}))

const { db } = app.get(Database)
const ana = await userFactory.create(db, { name: 'Ana' }) // the row, with its id
userFactory.make() // an object to send as a body: nothing is written

await app.request(`/users/${ana.id}`, { method: 'DELETE' })
await assertNoRow(db, users, { id: ana.id })
const bo = await assertRow(db, users, { email: 'bo@example.com' }) // exactly one, returned
```

- The table types all of it: a column that `defaults` must give, a name that is not a
  column, a wrong type.
- `n` counts what this factory has made, from 1, so unique columns are unique without
  randomness. It is unique in the test file, not beyond: test files run in parallel and each
  starts at 1, which suits [a database per app](repositories.md#testing). On a database that
  the files share, or that stays between runs, put something of the file and the run in the
  value.
- A row of another table is made first and its id passed: `postFactory.create(db, { authorId: ana.id })`.
  Factories do not follow relations.
- A `match` compares columns for equality, `null` meaning no value (SQL `NULL`). A `json` or
  `jsonb` column is compared by what the document holds, whatever the order of its keys. A time that the database
  wrote itself has microseconds, which a `Date` does not: do not match on it.

## A typed client in tests

[`hinojs/client`](client.md) can call the app in-process, so requests and results in a test are
checked against the controllers.

## Vitest and Vite

Vitest 5 and Vite 8 compile TypeScript with Oxc, which leaves standard decorators
untouched, and the test fails with a syntax error. Add the plugin:

```ts
// vitest.config.ts
import { decorators } from 'hinojs/vite'
import { defineConfig } from 'vitest/config'

export default defineConfig({ plugins: [decorators()] })
```

It needs `esbuild` installed. See [Build tools](build-tools.md).

## Example

The [testing example](../examples/testing/app.test.ts) is a test file that replaces a service, a value behind a
token and the configuration. Every other example has an `app.test.ts` for its own feature.

All the examples are described in [Examples](examples.md).

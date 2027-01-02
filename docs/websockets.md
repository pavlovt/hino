# WebSockets

A route with `@Socket()` is a WebSocket: a connection that stays open and on which both sides
send, as a chat, a shared document or a game needs. When only the server has something to say,
[`@Sse()`](streaming.md) is simpler.

```powershell
pnpm add ws
```

```ts
import { Controller, createApp, type Input } from 'hinojs'
import { type Connection, type Handlers, Socket, sockets } from 'hinojs/ws'
import { z } from 'zod'

const chat = {
  params: z.object({ room: z.string().max(40) }),
  receive: { say: z.object({ text: z.string().min(1).max(500) }) }, // what a client may send
  send: { said: z.object({ from: z.string(), text: z.string() }) }, // what the server sends
}

@Controller('chat')
export class ChatController {
  @Socket(':room', chat)
  join({ params }: Input<typeof chat>, socket: Connection<typeof chat>): Handlers<typeof chat> {
    const { name } = Caller.get(socket.c)
    socket.join(params.room)
    return {
      say: ({ text }) => socket.room(params.room).send('said', { from: name, text }),
    }
  }
}

const app = await createApp({
  controllers: [ChatController],
  guards: [SignedIn],
  plugins: [sockets({ caller: (c) => Caller.find(c)?.name })],
})
```

`listen(app)` of `hinojs/node` serves it. An app that has a `@Socket()` route and no `sockets()`
plugin does not start, and neither does one without the `ws` package when it listens.

**The method runs once for each connection**, and what it returns are the handlers of that
connection: one function for each event of `receive`. What belongs to a connection is a variable in
the method. A route without `receive` returns nothing.

Write the return type, `Handlers<typeof chat>`: then the editor knows what `text` is, and a handler
for an event that does not exist is a type error. A missing one is an error without it too, and at
run time every upgrade of that route fails with a `500`.

## Before the socket opens

The request that opens a socket is an ordinary `GET` with an `Upgrade` header, and it passes what
every route has: middleware, guards, `@Public()`, `requireGuards`, `rateLimit()`, and the schemas
for `params`, `query`, `headers` and `cookies`. Then the method runs, and only when it has returned
is the socket opened. So a refusal is an HTTP status, and nothing was opened:

```ts
@Controller('documents')
class DocumentController {
  private documents = inject(DocumentService)

  @Socket(':id', editing)
  async edit({ params }: Input<typeof editing>, socket: Connection<typeof editing>): Promise<Handlers<typeof editing>> {
    const document = await this.documents.find(params.id)
    if (!document) throw new NotFoundException()
    await socket.send('content', document) // waits in line until the socket is open
    return { change: (change) => this.documents.apply(document.id, change) }
  }
}
```

`socket.c` is the Hono context of that request, with what the guards set. The method can already
send and join rooms; what it sends goes out first once the socket is open.

- **A refusal has no body.** The server answers an upgrade that is refused with the status alone,
  and a browser does not even show that: its `WebSocket` closes with the code 1006. Look in the
  access log, or in a test.
- **The guards run once.** What changes later, such as a sign-out or a role that is taken away,
  does not reach an open socket by itself: see [Signing out](#signing-out). That holds for
  `@Permission()` on the route too. `await this.access.of(socket.c)` in a message's handler asks
  [the application's rule](permissions.md#the-rule) again each time.
- A request that is no upgrade gets the same guards, and then a `426`. An upgrade is a `GET` with both
  `Upgrade: websocket` and `Connection: Upgrade`.
- **The request scope ends when the upgrade is answered**, not with the socket: `onRequestEnd` runs
  then. The controller is a singleton, and one with a `scope` stops the boot. So a handler has no
  request-scoped provider, and `app.resolve()` in it is an error. Take what it needs from `socket.c` into
  a variable while the method runs, such as the id of the user. What a message needs for itself, such
  as a transaction, a singleton service begins and ends inside the handler.
- A method has 30 seconds to return. After that the upgrade is refused with a `503`, and its place is
  free again.
- `@Get()`, `@Sse()`, `@HttpCode()`, `@Render()`, `@Tool()` and a `body` or
  `response` schema do not go with `@Socket()`: the app does not start.
- The OpenAPI document has no socket routes, for it has no words for them.
- Versions in the path work. A browser cannot send a version in a header.

## Who may connect: origins

A browser opens a WebSocket to any site without asking, and sends that site's cookies with it. CORS
does not apply. So `sockets()` looks at the `Origin` header, and refuses with a `403`:

- By default a page may open a socket to **the host it came from** and to no other.
- For a page on another host, list it:

```ts
sockets({ origins: ['https://app.example.com'] })
```

- A server that has TLS itself refuses a page of `http:`, also of its own host: anyone on the way can
  make one, and it would open a socket with the cookies of the user. Behind a proxy that ends TLS, Hino
  sees plain HTTP. There it refuses such a page when the proxy sends `X-Forwarded-Proto: https`, or
  `Forwarded` with `proto=https`, **and** [`trustProxy`](rate-limiting.md#the-clients-address) names that proxy. Without `trustProxy` the page
  passes, and one warning in the log says so. For a proxy that does not send the header, list the
  origin with `https:` in `origins`.
- An origin that is neither `http:` nor `https:`, as that of an app in a web view
  (`capacitor://app.example.com`), is never the same host. List it.
- The default compares two headers of one request. It does not help an app that has no sign-in because
  only its network reaches it: a site can point its own name at your address (DNS rebinding), and then
  both headers have that name. Set `origins` there.
- The list replaces the default. A function, `(origin, c) => boolean`, decides for itself; only
  `true` lets the request pass.
- A request without `Origin` passes, for it is not from a browser. That is no gap: such a client
  could send any origin. Who the caller is, is for the guards.

Behind a proxy that changes the `Host` header, the default refuses your own pages. List the origin
then. The first refusal is a warning in the log, with the origin.

## Signing in

**With cookies** there is nothing to do: the browser sends them with the upgrade.

**With a bearer token** there is a difficulty: a browser cannot set a header for a WebSocket. The
[client](#the-client) offers the token as a subprotocol instead, `hino.bearer` and then the token,
and Hino makes an `Authorization: Bearer …` header of it in front of the guards. So the guards
read what they always read, `jwtAuth()` too. In a page without Hino's client:

```ts
new WebSocket('wss://api.example.com/chat/lobby', ['hino.bearer', token])
```

- **The characters of the token.** A subprotocol takes letters, digits and ``!#$%&'*+-.^_`|~``. A
  JWT fits, and so do hex and base64url without padding. A token with `=`, `/`, a comma or a space
  does not. The client gives an error for it that does not show the token. Encode such a token, or
  use a cookie.
- **Do not put a token in the URL.** URLs are written to logs.
- Hino writes the token in no log line, error or span. The app's `middleware` runs before the token
  is moved, so there it is still in the `sec-websocket-protocol` header: do not log that one.

### Signing out

`disconnect()` closes every socket of a caller, on every instance, also one that is just opening.
Call it where the session ends or a permission is taken away, **after** that has been saved:

```ts
@Injectable()
class SessionService {
  private sockets = inject(Sockets)

  async signOut(user: { id: number }) {
    await removeSessions(user.id)
    await this.sockets.disconnect(user.id)
  }
}
```

It needs the option `caller`, which says whose a socket is. The client gets the code 4401, and
Hino's client then does not connect again. A socket that is just opening opens only to say so: what
was sent to it before that is dropped.

What nobody tells the app, a token that expires for instance, is found by `maxAge`: a socket is
closed after an hour, or up to a tenth earlier so that not all go at once. The client connects
again, and the guards see it again.

## Messages

A message is one text frame of JSON, in both directions, the same as with Nest's `ws` adapter:

```json
{ "event": "say", "data": { "text": "Hello" } }
```

- **Incoming data is validated** with the schema of its event, and the handler gets the output. An
  event without data has the schema `z.undefined()`.
- **One at a time.** The messages of one socket are handled in the order they came. While an async
  handler runs nothing more is read from that socket, so a client that sends too fast waits, and
  memory does not grow, also with `rate: false`. What had been read by then waits in memory: about
  64 KB for a socket on Node. A Durable Object cannot stop reading, so there a socket is closed with
  1008 when more than `maxBuffered` waits. Other sockets go on. Do not `await` something in a handler
  that only a later message of the same socket brings.
- **Outgoing data** passes its schema as a `response` does: fields that are not in it are not sent.
  `createApp({ validateResponses: false })` turns that off here too. Data that does not match is not
  sent; the promise of `send()` rejects, and it is in the log. So a `send()` need not be awaited.
- With a `send` schema that is itself async, `await` each `send()` where the order matters.

### Errors

What a handler throws goes to that client as an event `error`, and the socket stays open. Its data
is the problem document of any other route, `mapError` included, with the event it is about:

```json
{ "event": "error", "data": { "type": "about:blank", "title": "Forbidden", "status": 403, "detail": "Read only", "event": "say" } }
```

Data that does not match the schema is a `400` with an `errors` list, and so is an event that the
route does not have. An error that is not an `HttpException` is logged, and the client sees a `500`
and nothing of what happened. To end the connection, call `socket.close(4403, 'No')`.

There is no answer to a message, as Socket.IO has with acknowledgements. For a question with an
answer, call an ordinary route.

## Rooms

A room is a name. A socket joins and leaves with `socket.join(name)` and `socket.leave(name)`, and
leaves every room when it ends.

```ts
socket.room('lobby').send('said', message) // everyone in it
socket.room('lobby').except(socket).send('typing', { name }) // everyone but this one
```

Rooms belong to their route: a room `7` of the chat has nothing to do with a room `7` of the
documents. A socket can send to a room that it is not in, so **check a name that comes from the
client** before `join()` or `room()`, as you would check an id.

Code without a connection, such as a service, an event listener or a queue consumer, names the
route by its controller and method:

```ts no-check
import { ChatController } from './chat.controller.js'

@Injectable()
class Announcements {
  private chat = inject(Sockets).of(ChatController, 'join')

  announce(room: string, text: string) {
    return this.chat.room(room).send('said', { from: 'the house', text })
  }
}
```

`.all()` in place of `.room(name)` is every socket of the route.

### More than one instance

Each instance has its own sockets. With a transport, a send to a room reaches those of the others
too:

```ts
import { redisTransport } from 'hinojs/events'

sockets({ transport: redisTransport(redis, { channel: 'shop:sockets' }) })
```

- **Send from a place that runs once.** A send reaches every instance, so one from an `@OnEvent()`
  listener of a `broadcast`, which runs on every instance, arrives once for each. Use `emit` there,
  or send where the change is made.
- **Each application needs a channel of its own**, as `shop:sockets` here. Two applications with one
  channel reach each other: a room of the same name on a route of the same path gets the messages of
  both, and `disconnect(7)` closes the sockets of user 7 in both. Hino cannot tell them apart.
- It is not the channel of `events()` either. `sockets()` drops what `events()` broadcasts there, but
  `events()` logs a warning for each message of a socket.
- Whoever can publish on the channel can send to every socket: the messages of the other instances
  are not checked again.
- Instances of two versions of Hino, as during a deployment, may not understand each other. Then a
  send stays in the instances of one version, and one warning says so.
- **What is sent may be lost.** Redis keeps nothing for an instance that is not connected at that
  moment, and a client that is between two connections misses what is sent meanwhile. So keep the state
  in the database, and let a client read it again each time it connects: send it from the method,
  as `edit` above does.
- The connection to Redis is the app's own, and the app closes it: see
  [one connection](instances.md#one-redis-connection).

**Who is in a room** is not something Hino can say over several instances. Keep a table or a
Redis set: add the user in the method, remove it in `onClose`, and let an entry expire, because an
instance that is killed removes nothing.

## The end of a socket

`socket.onClose(done)` calls `done` once, whatever ended the connection. `done` gets the `code` and
the `reason`, and `socket.rooms` still has the rooms it was in. Register it before the first
`await` of the method: a client may leave while the method runs.

`input.signal` aborts at the same moment. Pass it to what a handler waits for.

| Code | Who closes, and why | Does Hino's client connect again? |
| --- | --- | --- |
| 1000 | `socket.close()`, or `maxAge` (reason `Reconnect`) | yes |
| 1001 | the app is closing; or a browser leaves the page | yes |
| 1003 | a binary message: they are not taken | no |
| 1006 | the connection broke, or the upgrade was refused | yes |
| 1007 | a message that is not JSON with an `event` | no |
| 1008 | too many messages: `rate` | yes |
| 1009 | a message larger than `maxMessage` | yes |
| 1011 | something in front of the route changed the answer after the socket was accepted | yes |
| 4401 | `disconnect()` | no |
| 4400 to 4499 | yours: `socket.close(4403, 'No')`. The client is not to come back | no |
| 3000 to 3999, 4000 to 4399, 4500 to 4999 | yours | yes |

A client that went away without a word is found by a ping every 30 seconds: when the next one is
due and the last was not answered, the socket is cut. While a handler runs nothing is read from the
socket, so a ping sent then does not count.

## Limits

All of them are options of `sockets()`, for the whole app, and each instance counts for itself.

| Option | Default | What happens beyond it |
| --- | --- | --- |
| `maxPerCaller` | 10 for a known caller, 100 for an address | the upgrade is refused with a `429` |
| `maxMessage` | 65536 bytes | closed with 1009, before the message is read into memory |
| `rate` | `{ limit: 100, window: 10_000 }` for each socket; `false` for none | closed with 1008 |
| `maxBuffered` | 1048576 bytes that wait for a client that reads slowly | the connection is cut at the next send |
| `maxAge` | 3600000 ms; `false` for none | closed with 1000 |

**`maxPerCaller`** counts by what `caller` returns: 10 is a user with ten tabs. Without `caller`, or
where it returns nothing, the client's address is counted, and there the default is 100, because an
office or a mobile network has one address for many people. A number you give holds for both. Behind
a proxy, set [`trustProxy`](rate-limiting.md#the-clients-address), or everybody has the address of
the proxy and shares its 100.

`rateLimit()` counts upgrades like any request, not messages.

## The client

The [typed client](client.md) knows a socket route by its controller. The call returns at once:

```ts
const client = createClient<Api>(manifest, {
  baseUrl: 'https://api.example.com',
  headers: async () => ({ authorization: `Bearer ${await getToken()}` }),
})

const room = client.chat.join({ params: { room: 'lobby' } })
room.on('open', reload) // after each connect: what was sent meanwhile was missed
room.on('said', show) // gets the data, here { from, text }
room.on('error', report) // gets a problem document
room.on('close', update) // gets { code, reason, reconnecting }

room.send('say', { text: 'Hello' }) // false when it is not open: nothing is kept for later
room.close()
```

- It connects again by itself: after one second, then two, up to 30, each a little less at random so
  that not all clients come at once. The table above says after which codes it does not. An upgrade
  that is refused looks to a browser like a broken connection, so it is tried again too: call
  `close()` when the user signs out.
- `headers` is asked before each attempt, so a new token is used. Only a bearer token of it can be
  sent. A call takes `params` and `query`, and no headers or cookies: a browser sends its own.
- `on()` returns a function that removes the listener. An error that a listener throws is reported as
  an uncaught one, which ends a Node process; the socket and the other listeners go on.
- A frame that is not a message of the form above is dropped.
- An event of yours cannot be named `error`, `open` or `close` in `send`, nor `error` in `receive`.
- Node 22 and later have a `WebSocket`. Another one goes in the option `WebSocket`.

## Tests

`connect()` opens a socket without a server, through the app's middleware, guards and validation:

```ts
import { connect, createTestApp } from 'hinojs/testing'

const app = await createTestApp({ ...options, overrides: [signedInAs({ name: 'ada' })] })
const socket = await connect(app, '/chat/lobby')
socket.send('say', { text: 'Hello' })
expect(await socket.next('said')).toEqual({ event: 'said', data: { from: 'ada', text: 'Hello' } })
await app.close()
expect((await socket.closed).code).toBe(1001)
```

`next()` waits up to a second, and `messages` has everything so far. A refused upgrade rejects with
`SocketRefused`, which has the `status`, and the `response` with the problem document that a real
server leaves out. `app.request()` cannot open a socket.

## The server

Sockets on Node need `@hono/node-server` 2.1.13 or later and `ws` 8.23.4 or later. `listen()` does
the rest. On Cloudflare Workers a Durable Object has them: see [Cloudflare Workers](cloudflare.md#websockets).

**Use Node 22.21, 24.9 or later.** An older one gives every request with an `Upgrade` header to the
WebSocket server. A plain request that offers another protocol, as Java's HTTP client does with
`Upgrade: h2c`, then gets a `400` in place of its answer, on every route of the app. `listen()` logs a
warning there. A `POST` with `Upgrade: websocket` runs the `@Get()` of its path there. Sockets
themselves work.

For [a server of your own](lifecycle.md#a-server-of-your-own):

```ts
import { createAdaptorServer } from '@hono/node-server'
import { gracefulShutdown, websocket } from 'hinojs/node'

const server = createAdaptorServer({
  fetch: app.fetch,
  websocket: await websocket(app),
  // Other protocols and methods stay ordinary requests, which `listen()` does by itself.
  serverOptions: {
    shouldUpgradeCallback: (request) =>
      request.method === 'GET' && request.headers.upgrade?.toLowerCase() === 'websocket',
  },
})
server.listen(3000)
gracefulShutdown(app, server)
```

- A server with a second `upgrade` listener, for another WebSocket library, must keep the two
  apart by path. A refused upgrade is answered only when Hino's is the only listener.
- Behind a proxy, let it pass the upgrade on (`proxy_set_header Upgrade` and `Connection` in nginx)
  and let it keep a connection without traffic for longer than the 30 seconds between two pings.
- `timeout()` of Hono ends a method that takes too long, not an open socket.

**Shutdown.** When the app closes, new upgrades get a `503`, and open sockets are closed with 1001 at
the same time as the streams end. Clients have `streamGrace` (2 seconds) to answer, and are then
cut. `listen()` waits for handlers and `onClose` functions that still run up to
`shutdownTimeout`, and `app.close()` up to five seconds more; the database is closed after that. What
else is connected at `shutdownTimeout` is cut: an upgrade that is not answered yet, and on a server of
your own also the sockets of another library. A
message that a client sends after the closing began is not read.

**Logs and traces.** The access log has the upgrade as a request with status `101`. At the level
`debug` there is a line for the end of each socket. With [`otel()`](opentelemetry.md) every
message is a span of its own, `socket.message /chat/:room say`.

## Not like Nest

| Nest | Hino |
| --- | --- |
| a `@WebSocketGateway()` class with `@SubscribeMessage('say')` methods | a `@Socket(path, schemas)` route in a controller, which returns one handler for each event |
| `handleConnection`, `handleDisconnect` | the body of the method, and `socket.onClose()` |
| `@MessageBody()`, `@ConnectedSocket()` | the handler's argument, and the `socket` that the method got |
| `server.to(room).emit()`, `client.broadcast.to(room)` | `socket.room(name).send()`, with `.except(socket)`; from a service `inject(Sockets).of(Controller, 'method')` |
| guards on a gateway, which run for each message | guards run once, for the upgrade; `disconnect()` and `maxAge` are for what changes later |
| `WsException`, exception filters | throw an `HttpException`: the client gets the `error` event |
| Socket.IO, unless you choose the `ws` adapter | plain WebSocket. A Socket.IO client cannot connect |
| `RedisIoAdapter` | `sockets({ transport: redisTransport(redis, { channel: 'shop:sockets' }) })` |
| the return value is the acknowledgement | none: call a route |

## Example

The [websockets example](../examples/websockets/app.ts) is a chat with rooms behind a cookie login, with a
page to try it in, a service that sends to a room, and a sign-out that closes the sockets.

All the examples are described in [Examples](examples.md).

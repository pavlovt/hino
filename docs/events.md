# Events

The events plugin lets one provider announce that something happened and others react,
without importing each other. It works in-process.

```ts
import { createApp, Injectable, inject } from 'hinojs'
import { createEvent, EventBus, events, OnEvent } from 'hinojs/events'

export const UserCreated = createEvent<{ id: number; email: string }>('user.created')

@Injectable()
class UserService {
  private bus = inject(EventBus)
  private db = inject(Database)

  async create(email: string) {
    const user = await this.db.insertUser(email)
    await this.bus.emit(UserCreated, user)
    return user
  }
}

@Injectable()
class WelcomeMailer {
  @OnEvent(UserCreated)
  async send(user: { id: number; email: string }) {}
}

const app = await createApp({ controllers, plugins: [events()], providers: [WelcomeMailer] })
```

`createEvent<T>()` gives an event a payload type. The compiler then checks both sides: what
`emit` is given and what an `@OnEvent` method accepts. Plain strings work too, without the
check: `bus.emit('cache.cleared')`, `@OnEvent('cache.cleared')`.

A provider that only listens is not injected by anything, so list it in `providers`.
Listeners are collected once, at boot, from the singletons: `@OnEvent` on a request-scoped
or transient provider stops the boot, and a singleton that is first created by a request
logs a warning that its listeners will not run. While the Redis connection is down, an
instance hears no broadcast; the bus logs `Event transport error` then.

## What `emit` does

`emit` calls every listener and returns a promise that resolves when all have finished.

- Await it when the caller should wait, as above.
- Do not await it for fire-and-forget: `void this.bus.emit(UserCreated, user)`.
- A listener that throws is logged with the event name. The other listeners still run, and
  `emit` does not reject.

On `app.close()`, listeners that are still running are awaited. For what they emit
meanwhile the app waits five seconds more.

A listener is called with the payload alone. The one exception, since 0.36.0, is an event that came
through the [outbox](outbox.md#events): it has a second argument, `(payload, message?: EventMessage)`,
with the event's `id`. A method with an optional second parameter of its own, such as
`send(user, force = false)`, gets the message there for such an event, so give it a listener of its own.

## Every instance: `broadcast`

`emit` reaches the listeners of this process. In an app that runs as more than one
instance, `broadcast` reaches the listeners of all of them:

```ts
import { events, redisTransport } from 'hinojs/events'

const app = await createApp({
  plugins: [events({ transport: redisTransport(redis) })],
  providers: [PriceCache],
})

await app.get(EventBus).broadcast(PriceChanged, { sku: 'tea' })
```

Use it for what each instance does for itself, such as dropping a cached value. Every
instance runs every listener, so work that must happen once belongs in a
[queue](queues.md). Without a transport, `broadcast` is `emit`.

**A listener may broadcast**, also the event it was called for, but each instance does so: with four of them
the next event is broadcast four times, and one that leads to itself would go round for ever. So at most ten
broadcasts may lead to one another, counted across instances and timers. The next one is not sent, `broadcast`
resolves, and the log has the error `An event was not broadcast`. An `emit` does not count. A listener that
sets a timer to broadcast its own event is stopped after ten rounds too: use [`@Interval()`](jobs.md) for that.
An honest chain that may be longer, as along a tree, needs `events({ maxHops: 20 })`. Better is one event
with all that has changed: with several instances the number of messages grows with each round.
What goes through a [queue](queues.md) or the [outbox](outbox.md) starts to count again.

[More than one instance](instances.md#an-event-for-every-instance) has the rules: what the
payload may be, what `broadcast` waits for, and how to write a transport.

## Listening without a decorator

```ts
const off = app.get(EventBus).on(UserCreated, (user) => console.log(user.id))
off() // stop listening
```

## Limits

A listener for an event of a plugin, such as `JobFailed` of `hinojs/queue`, is called only
in an app that has `events()`. Without it nothing is emitted, and nothing says so.

An `emit` stays inside one process, and no event is stored: if the process stops before a
listener runs, the event is gone, and a `broadcast` does not reach an instance that is
down. For work that must survive a restart, or that one machine must do once, use a
[queue](queues.md). For an event that belongs to data in a database, [`outbox.emit()`](outbox.md#events)
stores it in the same transaction and emits it after the commit.

## Example

The [events example](../examples/events/app.ts) has a typed event, a service that emits it and listeners
that do not import the emitter, with a test.

All the examples are described in [Examples](examples.md).

# Events

The events plugin lets one provider announce that something happened and others react,
without importing each other. It works in-process.

```ts
import { createApp, Injectable, inject } from 'hino'
import { createEvent, EventBus, events, OnEvent } from 'hino/events'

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

## What `emit` does

`emit` calls every listener and returns a promise that resolves when all have finished.

- Await it when the caller should wait, as above.
- Do not await it for fire-and-forget: `void this.bus.emit(UserCreated, user)`.
- A listener that throws is logged with the event name. The other listeners still run, and
  `emit` does not reject.

On `app.close()`, listeners that are still running are awaited.

## Listening without a decorator

```ts
const off = app.get(EventBus).on(UserCreated, (user) => console.log(user.id))
off() // stop listening
```

## Limits

A listener for an event of a plugin, such as `JobFailed` of `hino/queue`, is called only
in an app that has `events()`. Without it nothing is emitted, and nothing says so.

Events stay inside one process and are not stored: if the process stops before a listener
runs, the event is gone. For work that must survive a restart or run on another machine,
use a [queue](queues.md).

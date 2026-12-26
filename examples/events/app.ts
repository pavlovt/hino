/**
 * Events: one provider says that something happened and others react with @OnEvent(), without
 * importing each other. In one process only.
 *
 * Guide: docs/events.md
 *
 * Not like Nest: no `EventEmitterModule.forRoot()` and no `EventEmitter2`. `createEvent`
 * gives an event a payload type, so the compiler checks what is emitted and what a
 * listener accepts. `emit` returns a promise for all listeners. For work that must
 * survive a restart, use a queue (examples/queues).
 */
import { type AppOptions, Controller, createApp, Injectable, type Input, inject, Post } from 'hinojs'
import { createEvent, EventBus, events, OnEvent } from 'hinojs/events'
import { z } from 'zod'

interface User {
  id: number
  email: string
}

export const UserCreated = createEvent<User>('user.created')

@Injectable()
export class UserService {
  private bus = inject(EventBus)
  private nextId = 1

  async create(email: string) {
    const user = { id: this.nextId++, email }
    // Awaited: the request waits for the listeners. `void this.bus.emit(...)` would not.
    await this.bus.emit(UserCreated, user)
    return user
  }
}

@Injectable()
export class WelcomeMailer {
  readonly sent: string[] = []

  @OnEvent(UserCreated)
  async welcome(user: User) {
    this.sent.push(user.email)
  }
}

@Injectable()
export class Statistics {
  users = 0

  @OnEvent(UserCreated)
  count() {
    this.users += 1
    // A listener that throws is logged. The others still run, and emit() does not reject.
    if (this.users === 2) throw new Error('statistics are down')
  }
}

const createUser = { body: z.object({ email: z.email() }) }

@Controller('users')
export class UserController {
  private users = inject(UserService)

  @Post('', createUser)
  create({ body }: Input<typeof createUser>) {
    return this.users.create(body.email)
  }
}

export const options = {
  controllers: [UserController],
  plugins: [events()],
  // Nothing injects a class that only listens, so list it.
  providers: [WelcomeMailer, Statistics],
} satisfies AppOptions

export const buildApp = () => createApp(options)

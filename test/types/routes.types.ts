// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context } from 'hono'
import { z } from 'zod'
import { Controller, Get, type Input, Post } from '../../src/index.js'

const createNote = {
  params: z.object({ id: z.coerce.number() }),
  body: z.object({ text: z.string() }),
}

type Expect<T extends true> = T
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

export type InputTypes = [
  Expect<Equal<Input<typeof createNote>['params'], { id: number }>>,
  Expect<Equal<Input<typeof createNote>['body'], { text: string }>>,
  Expect<Equal<Input<typeof createNote>['query'], Record<string, string>>>,
  Expect<Equal<Input['body'], undefined>>,
]

@Controller('notes')
export class Notes {
  // The usual form: the handler takes the Input of its schemas.
  @Post(':id', createNote)
  ok({ params, body }: Input<typeof createNote>, c: Context) {
    return c.json({ id: params.id, text: body.text })
  }

  // A handler may ignore its arguments.
  @Post('ignored', createNote)
  ignored() {}

  // Parts without a schema can be typed by hand.
  @Get(':slug')
  free({ params }: { params: { slug: string } }) {
    return params.slug
  }

  // @ts-expect-error the body type does not match the schema
  @Post('wrong-body', createNote)
  wrongBody(_input: { body: { text: number } }) {}

  // @ts-expect-error the handler asks for a field the schema does not produce
  @Post('extra-field', createNote)
  extraField(_input: { body: { text: string; missing: string } }) {}

  // @ts-expect-error a body is only available when the route declares a body schema
  @Get('no-body-schema')
  noBodySchema(_input: { body: { text: string } }) {}

  // @ts-expect-error the second argument is the Hono context
  @Get('wrong-context')
  wrongContext(_input: Input, _c: string) {}
}

// Events: the listener's parameter is checked against the event's payload type.
import { createEvent, type EventBus, OnEvent } from '../../src/events/index.js'

const UserCreated = createEvent<{ id: number }>('user.created')

export class Listeners {
  @OnEvent(UserCreated)
  ok(_user: { id: number }) {}

  // @ts-expect-error the payload has no `email`
  @OnEvent(UserCreated)
  wrong(_user: { id: number; email: string }) {}
}

export function emits(bus: EventBus) {
  void bus.emit(UserCreated, { id: 1 })
  // @ts-expect-error the payload is required and typed
  void bus.emit(UserCreated, { id: 'one' })
}

// Queues: producers and consumers are checked against the queue's payload types.
import type { StandardSchemaV1 } from '@standard-schema/spec'
import { Consume, createQueue, type JobContext, type Queues } from '../../src/queue/index.js'

declare const emailSchema: StandardSchemaV1<{ to: string; at: string }, { to: string; at: Date }>
const Emails = createQueue('emails', emailSchema)

export class Consumers {
  @Consume(Emails)
  ok(_email: { to: string; at: Date }, _job: JobContext) {}

  // @ts-expect-error the consumer receives the schema's output: `at` is a Date
  @Consume(Emails)
  wrong(_email: { to: string; at: string }) {}
}

export function produces(queue: Queues) {
  void queue.add(Emails, { to: 'a@b.c', at: '2027-01-01' })
  // @ts-expect-error producers pass the schema's input: `at` is a string
  void queue.add(Emails, { to: 'a@b.c', at: new Date() })
}

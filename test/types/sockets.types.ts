// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import type { Context } from 'hono'
import { z } from 'zod'
import { type ClientSocket, createClient } from '../../src/client/index.js'
import { Controller, Get, type Input, inject } from '../../src/index.js'
import { type Connection, type Handlers, Socket, Sockets } from '../../src/ws/index.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T

const chat = {
  params: z.object({ room: z.string() }),
  query: z.object({ since: z.coerce.number<string>().optional() }),
  receive: { say: z.object({ text: z.string().default('') }), typing: z.undefined() },
  send: { said: z.object({ text: z.string(), at: z.date() }), left: z.undefined() },
}
type Chat = typeof chat
const feed = { send: { price: z.number() } }

@Controller('chat')
export class ChatController {
  @Socket(':room', chat)
  join({ params, query }: Input<Chat>, socket: Connection<Chat>): Handlers<Chat> {
    params.room.toUpperCase()
    query.since?.toFixed()
    // @ts-expect-error the schema has no such parameter
    params.other
    void socket.send('said', { text: 'x', at: new Date() })
    void socket.send('left')
    // @ts-expect-error `send` has no such event
    void socket.send('say', { text: 'x' })
    // @ts-expect-error a date, not its text
    void socket.room('x').send('said', { text: 'x', at: '2026' })
    // @ts-expect-error the data is missing
    void socket.room('x').except(socket).send('said')
    return {
      // The output of the schema: the default is filled in.
      say: ({ text }) => void text.toUpperCase(),
      typing: async (data) => {
        const nothing: undefined = data
        return nothing
      },
    }
  }

  // It may be async, and one that receives nothing may return nothing.
  @Socket('feed', feed)
  async feed(_input: Input<typeof feed>, socket: Connection<typeof feed>) {
    await socket.send('price', 1)
  }

  @Socket('plain')
  plain() {}

  // @ts-expect-error a handler is missing
  @Socket('missing', chat)
  missing(_input: Input<Chat>, _socket: Connection<Chat>) {
    return { say: () => {} }
  }

  // @ts-expect-error a handler takes other data than the schema gives
  @Socket('wrong', chat)
  wrong(_input: Input<Chat>, _socket: Connection<Chat>) {
    return { say: (_text: string) => {}, typing: () => {} }
  }

  // @ts-expect-error the second parameter is the connection, not the Hono context
  @Socket('context', chat)
  context(_input: Input<Chat>, _c: Context): Handlers<Chat> {
    return { say: () => {}, typing: () => {} }
  }

  misnamed(): Handlers<Chat> {
    // @ts-expect-error `receive` has no event `sya`
    return { say: () => {}, typing: () => {}, sya: () => {} }
  }

  @Get()
  list(): number[] {
    return []
  }

  @Get('one')
  one(_input: Input, _c: Context) {
    return { id: 1 }
  }
}

export class Service {
  room = inject(Sockets).of(ChatController, 'join').room('lobby')

  send() {
    void this.room.send('said', { text: 'x', at: new Date() })
    // @ts-expect-error wrong data
    void this.room.send('said', { text: 1, at: new Date() })
    void inject(Sockets).of(ChatController, 'feed').all().send('price', 1)
    // @ts-expect-error an event of another route
    void inject(Sockets).of(ChatController, 'feed').all().send('said', {})
    // @ts-expect-error not a socket route
    inject(Sockets).of(ChatController, 'list')
    // @ts-expect-error not a socket route either: it takes the Hono context
    inject(Sockets).of(ChatController, 'one')
  }
}

const client = createClient<{ chat: typeof ChatController }>({})
const room = client.chat.join({ params: { room: 'x' }, query: { since: '1' } })
export type Rooms = [
  Expect<Equal<typeof room, ClientSocket<Chat>>>,
  Expect<Equal<ReturnType<typeof client.chat.list>, Promise<number[]>>>,
  Expect<Equal<ReturnType<typeof client.chat.one>, Promise<{ id: number }>>>,
  Expect<Equal<ReturnType<typeof client.chat.feed>, ClientSocket<typeof feed>>>,
]
// The input of the schema: what it fills in may be left out.
room.send('say', {})
room.send('typing')
// @ts-expect-error the server sends it, the client does not
room.send('said', { text: 'x', at: new Date() })
// @ts-expect-error wrong data
room.send('say', { text: 1 })
room.on('said', ({ text, at }) => {
  // After JSON a date is text.
  const both: [string, string] = [text, at]
  return void both
})
// @ts-expect-error the client sends it, the server does not
room.on('say', () => {})
room.on('open', () => {})
room.on('close', ({ code, reason, reconnecting }) => void [code.toFixed(), reason.trim(), !reconnecting])
room.on('error', (problem) => void problem.detail?.trim())
// @ts-expect-error the path parameter is missing
client.chat.join()
// @ts-expect-error a browser cannot send headers with a socket
client.chat.join({ params: { room: 'x' }, headers: { a: 'b' } })
client.chat.feed()

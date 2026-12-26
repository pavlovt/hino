/**
 * WebSockets: a chat with rooms behind a cookie login, with a schema for each event of each
 * direction, a service that sends to a room, and a sign-out that closes the sockets.
 *
 * Guide: docs/websockets.md
 *
 * Not like Nest: no gateway class and no `@SubscribeMessage()`. A socket is a route of a
 * controller, its method runs once for each connection, and it returns one handler for each event.
 */
import { randomUUID } from 'node:crypto'
import {
  type AppOptions,
  Controller,
  createApp,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
  Public,
} from 'hinojs'
import { auth, callerKey, SignedIn } from 'hinojs/auth'
import { memoryTransport } from 'hinojs/events'
import { type Connection, type Handlers, Socket, Sockets, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { page } from './page.js'

export interface User {
  name: string
}
export const Caller = callerKey<User>()

/** Stands for a session store: whoever gives a name is signed in as that name. */
@Injectable()
export class Sessions {
  private users = new Map<string, User>()

  start(name: string): string {
    const id = randomUUID()
    this.users.set(id, { name })
    return id
  }
  find(id: string | undefined): User | null {
    return (id !== undefined && this.users.get(id)) || null
  }
  end(id: string | undefined) {
    if (id !== undefined) this.users.delete(id)
  }
}

const chat = {
  params: z.object({ room: z.string().regex(/^[a-z]{1,20}$/) }),
  // What a client may send, and what the server sends: a schema for the data of each event.
  receive: {
    say: z.object({ text: z.string().trim().min(1).max(500) }),
    typing: z.undefined(),
  },
  send: {
    said: z.object({ from: z.string(), text: z.string(), at: z.date() }),
    typing: z.object({ from: z.string() }),
    joined: z.object({ name: z.string() }),
    left: z.object({ name: z.string() }),
  },
}

@Controller('chat')
export class ChatController {
  @Socket(':room', chat)
  async join(
    { params }: Input<typeof chat>,
    socket: Connection<typeof chat>,
  ): Promise<Handlers<typeof chat>> {
    // The guards have run, and nothing is open yet: what is thrown here is an HTTP error.
    if (params.room === 'cellar') throw new NotFoundException('No such room')
    const { name } = Caller.get(socket.c)
    const room = socket.room(params.room)

    socket.join(params.room)
    await room.except(socket).send('joined', { name })
    socket.onClose(() => room.send('left', { name }))

    return {
      say: ({ text }) => room.send('said', { from: name, text, at: new Date() }),
      typing: () => room.except(socket).send('typing', { from: name }),
    }
  }
}

/** Sends to a room without a connection: from a route here, and as well from a job or a consumer. */
@Injectable()
export class Announcements {
  private rooms = inject(Sockets).of(ChatController, 'join')

  announce(room: string, text: string) {
    return this.rooms.room(room).send('said', { from: 'the house', text, at: new Date() })
  }
}

const announcement = { body: z.object({ room: z.string(), text: z.string() }) }
const signIn = { body: z.object({ name: z.string().regex(/^[a-z]{1,20}$/) }) }

@Controller()
export class SiteController {
  private sessions = inject(Sessions)
  private announcements = inject(Announcements)
  private sockets = inject(Sockets)

  @Public()
  @Get()
  home(_input: Input, c: Context) {
    return c.html(page)
  }

  @Public()
  @Post('sign-in', signIn)
  @HttpCode(204)
  signIn({ body }: Input<typeof signIn>, c: Context) {
    setCookie(c, 'session', this.sessions.start(body.name), { httpOnly: true, sameSite: 'Lax', path: '/' })
  }

  @Post('sign-out')
  async signOut(_input: Input, c: Context) {
    this.sessions.end(getCookie(c, 'session'))
    deleteCookie(c, 'session')
    // The guards of an open socket do not run again, so it is closed here, on every instance.
    await this.sockets.disconnect(Caller.get(c).name)
  }

  @Post('announcements', announcement)
  @HttpCode(204)
  async announce({ body }: Input<typeof announcement>) {
    await this.announcements.announce(body.room, body.text)
  }
}

export const options = (): AppOptions => ({
  controllers: [ChatController, SiteController],
  plugins: [
    auth<User>({
      authenticator: () => {
        const sessions = inject(Sessions)
        return { authenticate: (c) => sessions.find(getCookie(c, 'session')) }
      },
    }),
    sockets({
      // Whose a socket is: for the number that one user may have open, and for disconnect().
      caller: (c) => Caller.find(c)?.name,
      // Only pages of the same host may open one, which is the default. For a page of another host:
      // origins: ['https://chat.example.com'],
      // One instance. For several: redisTransport(redis, { channel: 'chat:sockets' })
      transport: memoryTransport(),
      // What one socket and one user may do: a message of 16 KiB, 20 messages in 10 seconds,
      // and 5 sockets open. A socket that sends more is closed.
      maxMessage: 16 * 1024,
      rate: { limit: 20, window: 10_000 },
      maxPerCaller: 5,
    }),
  ],
  guards: [SignedIn],
  requireGuards: true,
})

export const buildApp = () => createApp(options())

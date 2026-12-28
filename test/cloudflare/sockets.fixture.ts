// The Workers that `sockets.workers.ts` runs on workerd: a chat whose sockets are in a Durable Object. The
// variable `CASE` says which limits the app has.
import {
  type App,
  type CanActivate,
  Controller,
  clientAddress,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  Post,
  UnauthorizedException,
  UseGuards,
} from 'hinojs'
import { type CreateWorkerOptions, createWorker } from 'hinojs/cloudflare'
import { type SocketObjectClass, socketObject } from 'hinojs/cloudflare/objects'
import { EventBus, events, OnEvent } from 'hinojs/events'
import { rateLimit } from 'hinojs/rate-limit'
import { Cron, schedule } from 'hinojs/schedule'
import { type Connection, type Handlers, Socket, Sockets, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { z } from 'zod'

declare global {
  namespace Cloudflare {
    interface Env {
      CASE: string
      SOCKETS: { getByName(name: string): object }
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** `Bearer ada` is the user ada, and the one of nobody is refused. */
const userOf = (c: Context) => /^Bearer (\w+)$/.exec(c.req.header('authorization') ?? '')?.[1]

@Injectable()
class UserGuard implements CanActivate {
  canActivate({ c }: ExecutionContext) {
    if (userOf(c) === 'nobody') throw new UnauthorizedException('Who are you?')
    return true
  }
}

const chat = {
  params: z.object({ room: z.string().max(10) }),
  receive: {
    say: z.object({ text: z.string().min(1) }),
    slow: z.object({ ms: z.number(), name: z.string() }),
    count: z.undefined(),
    leave: z.undefined(),
    flood: z.object({ frames: z.number(), size: z.number() }),
    bye: z.undefined(),
    background: z.undefined(),
  },
  send: {
    hello: z.object({ id: z.string(), user: z.string().nullable(), address: z.string().nullable() }),
    said: z.object({ text: z.string() }),
    done: z.object({ name: z.string() }),
    count: z.object({ count: z.number(), app: z.number() }),
    noise: z.object({ noise: z.string() }),
    kept: z.object({ promises: z.number() }),
  },
}

/** What `waitUntil` of the object was given. */
let kept = 0

/** Counts in the memory of one app. */
@Injectable()
class Counter {
  value = 0
}

@Controller('chat')
@UseGuards(UserGuard)
class ChatController {
  private logger = inject(Logger)
  private counter = inject(Counter)
  private events = inject(EventBus)

  @Socket(':room', chat)
  async join(
    { params }: Input<typeof chat>,
    socket: Connection<typeof chat>,
  ): Promise<Handlers<typeof chat>> {
    const { c } = socket
    c.header('set-cookie', 'seen=yes')
    if (params.room === 'broken') throw new Error('No such luck')
    if (params.room === 'late') {
      this.logger.info('Late')
      await sleep(1500)
    }
    let count = 0
    socket.join(params.room)
    this.logger.info('Joined', { room: params.room })
    socket.onClose(async ({ code, reason }) => {
      await sleep(10)
      this.logger.info('Left', { room: params.room, code, reason, count, rooms: [...socket.rooms] })
    })
    void socket.send('hello', { id: socket.id, user: userOf(c) ?? null, address: clientAddress(c) ?? null })
    return {
      say: ({ text }) => void socket.room(params.room).except(socket).send('said', { text }),
      slow: async ({ ms, name }) => {
        await sleep(ms)
        await socket.send('done', { name })
      },
      count: () => void socket.send('count', { count: ++count, app: ++this.counter.value }),
      leave: () => socket.leave(params.room),
      flood: ({ frames, size }) => {
        for (let sent = 0; sent < frames; sent++) void socket.send('noise', { noise: 'x'.repeat(size) })
      },
      bye: () => socket.close(4123, 'Told'),
      background: () => {
        const before = kept
        void this.events.emit('something')
        void socket.send('kept', { promises: kept - before })
      },
    }
  }
}

@Controller()
class NewsController {
  private sockets = inject(Sockets)
  private counter = inject(Counter)

  @Get('counter')
  count() {
    return { app: ++this.counter.value }
  }

  @Post('news/:room')
  async tell(_input: Input, c: Context) {
    const room = this.sockets.of(ChatController, 'join').room(c.req.param('room')!)
    // Not awaited: they arrive all the same, and in this order.
    for (let n = 1; n < 10; n++) void room.send('said', { text: `news ${n}` })
    await room.send('said', { text: 'news 10' })
    return { sent: true }
  }

  @Post('sign-out/:user')
  async signOut(_input: Input, c: Context) {
    await this.sockets.disconnect(c.req.param('user')!)
    return { signedOut: true }
  }
}

@Injectable()
class Jobs {
  private sockets = inject(Sockets)
  private logger = inject(Logger)

  @OnEvent('something')
  heard() {}

  @Cron('0 * * * *')
  async hourly() {
    await this.sockets.of(ChatController, 'join').all().send('said', { text: 'one more hour' })
    this.logger.info('Hour told')
  }
}

/** Of the module, which the Worker and the object share here. */
let boots = 0

const worker = createWorker(({ CASE, SOCKETS }) => {
  // The first boot is that of the Worker, and the second that of the object.
  if (CASE === 'flaky' && ++boots === 2) throw new Error('The object does not start')
  return options(CASE, SOCKETS)
})

const options = (CASE: string, SOCKETS: Cloudflare.Env['SOCKETS']): CreateWorkerOptions => ({
  controllers: [ChatController, NewsController],
  providers: [Jobs],
  middleware: [
    async (c, next) => {
      c.header('x-app', 'chat')
      await next()
    },
  ],
  plugins: [
    schedule(),
    events(),
    rateLimit({ limit: 1000, window: 60_000 }),
    sockets({
      caller: userOf,
      maxMessage: 2000,
      maxBuffered: 20_000,
      ...(CASE === 'short' && { maxAge: 1000 }),
    }),
    {
      // A plain Hono route that opens a socket of its own, in the Worker.
      name: 'plain',
      setup: (app: App) =>
        void app.hono.get('/plain', () => {
          const { 0: client, 1: server } = new (globalThis as any).WebSocketPair()
          server.accept()
          server.send(JSON.stringify({ event: 'plain' }))
          return new Response(null, { status: 101, webSocket: client } as ResponseInit)
        }),
    },
  ],
  accessLog: true,
  // Without its binding, as when somebody forgot it.
  socketObjects: CASE === 'unbound' ? undefined : SOCKETS,
})

/** With what only a test asks for. */
export class HinoSockets extends socketObject(worker, { maxSockets: 12 }) {
  constructor(ctx: { waitUntil(promise: Promise<unknown>): void }, env: Cloudflare.Env) {
    const waitUntil = ctx.waitUntil.bind(ctx)
    ctx.waitUntil = (promise) => {
      kept++
      waitUntil(promise)
    }
    super(ctx, env)
  }

  override async roomSend(...args: Parameters<InstanceType<SocketObjectClass>['roomSend']>) {
    if (args[1] === 'fails') throw new Error('The object is ill')
    return super.roomSend(...args)
  }

  restart() {
    ;(this.ctx as unknown as { abort(why: string): void }).abort('A deployment')
  }
}

export default {
  ...worker,
  async fetch(request: Request, env: Cloudflare.Env, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    if (!request.url.endsWith('/_restart')) return worker.fetch(request, env, ctx)
    const object = env.SOCKETS.getByName('main') as { restart(): Promise<void> }
    await object.restart().catch(() => {})
    return new Response('restarted')
  },
}

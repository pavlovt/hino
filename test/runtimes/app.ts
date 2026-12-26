/**
 * The app of the runtime check (`pnpm check:runtimes`). Every runtime runs this same file against the
 * packed hinojs, so it uses only what a Request and a Response need and `node:async_hooks`.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  type AppOptions,
  BodyLimit,
  type CanActivate,
  Controller,
  clientAddress,
  createToken,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  type LoggerLike,
  type OnApplicationShutdown,
  Post,
  Sse,
  UseGuards,
} from 'hinojs'
import { EventBus, events, OnEvent } from 'hinojs/events'
import { Interval, schedule } from 'hinojs/schedule'
import type { Context } from 'hono'
import { setCookie } from 'hono/cookie'
import { requestId } from 'hono/request-id'
import { z } from 'zod'

/** What happened, for the checks to read. */
export const seen = {
  lines: [] as Array<Record<string, unknown>>,
  events: [] as string[],
  ticks: 0,
  streamsEnded: 0,
  shutdowns: 0,
  left: 0,
  signal: undefined as AbortSignal | undefined,
}

const current = new AsyncLocalStorage<string>()

const logger: LoggerLike = {
  debug: () => {},
  info: (message, fields) => void seen.lines.push({ message, ...fields }),
  warn: (message, fields) => void seen.lines.push({ message, ...fields }),
  error: (message, fields) => void seen.lines.push({ message, ...fields }),
}

@Injectable()
class Notes implements OnApplicationShutdown {
  private log = inject(Logger)

  async add(text: string) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    // The id is not an argument: it comes through the async context.
    this.log.info('note added', { requestId: current.getStore() })
    return { text }
  }

  @Interval(20)
  tick() {
    seen.ticks++
  }

  onApplicationShutdown() {
    seen.shutdowns++
    console.log('shutdown hook ran')
  }
}

@Injectable()
class Listener {
  @OnEvent('note.added')
  heard(text: string) {
    seen.events.push(text)
  }
}

class KeyGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    return context.c.req.header('x-key') === 'open'
  }
}

const note = { body: z.object({ text: z.string().min(1) }) }

@Controller()
class MainController {
  private notes = inject(Notes)
  private bus = inject(EventBus)

  @Get('hello')
  hello() {
    return { hello: 'world' }
  }

  @Post('notes', note)
  async add({ body }: Input<typeof note>) {
    const added = await this.notes.add(body.text)
    await this.bus.emit('note.added', body.text)
    return added
  }

  @UseGuards(KeyGuard)
  @Get('secret')
  secret() {
    return { secret: 42 }
  }

  @Get('boom')
  boom(): never {
    throw new Error('boom')
  }

  @BodyLimit(16)
  @Post('small')
  async small(_input: Input, c: Context) {
    return { length: (await c.req.text()).length }
  }

  @Post('bytes')
  async bytes(_input: Input, c: Context) {
    const bytes = await c.req.arrayBuffer()
    return c.body(bytes, 200, { 'content-type': 'application/octet-stream' })
  }

  @Get('cookies')
  cookies(_input: Input, c: Context) {
    setCookie(c, 'a', '1', { path: '/', httpOnly: true })
    setCookie(c, 'b', '2', { path: '/', sameSite: 'Lax' })
    return { sent: c.req.header('cookie') ?? null }
  }

  @Get('address')
  address(_input: Input, c: Context) {
    return { address: clientAddress(c) ?? null }
  }

  @Get('slow')
  async slow({ signal }: Input) {
    for (let i = 0; i < 100 && !signal.aborted; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    if (signal.aborted) seen.left++
    return { done: true }
  }

  @Get('signal')
  signal({ signal }: Input) {
    signal.addEventListener('abort', () => {})
    seen.signal = signal
    return { done: true }
  }

  /** Silent for longer than the 10 seconds after which Bun.serve closes by itself. */
  @Sse()
  @Get('quiet')
  async *quiet(_input: Input, c: Context) {
    // For this one request, Bun's server is told to wait for as long as it takes.
    if (c.req.query('untimed')) (c.env as { timeout?(r: Request, s: number): void }).timeout?.(c.req.raw, 0)
    yield { n: 1 }
    await new Promise((resolve) => setTimeout(resolve, 12_000))
    yield { n: 2 }
  }

  @Get('cookie-values')
  cookieValues(_input: Input, c: Context) {
    setCookie(c, 'signed', 'a=b%c;d e+f/g', {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Strict',
      maxAge: 60,
      expires: new Date(Date.UTC(2027, 0, 1)),
    })
    c.header('set-cookie', 'raw=100%; Path=/', { append: true })
    return { done: true }
  }

  @Sse()
  @Get('three')
  async *three() {
    for (const n of [1, 2, 3]) yield { n }
  }

  @Sse()
  @Get('forever')
  async *forever({ signal }: Input) {
    try {
      for (let n = 1; !signal.aborted; n++) {
        yield { n }
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    } finally {
      seen.streamsEnded++
    }
  }
}

/** `failBoots` on the global object makes that many boots fail, for the check of a first failed boot. */
const BOOT = createToken<boolean>('boot')

export function options(): AppOptions {
  const flags = globalThis as { failBoots?: number }
  return {
    controllers: [MainController],
    providers: [
      Listener,
      {
        provide: BOOT,
        useFactory: () => {
          if ((flags.failBoots ?? 0) > 0) {
            flags.failBoots!--
            throw new Error('the database is not there')
          }
          return true
        },
      },
    ],
    middleware: [requestId(), (c, next) => current.run(c.get('requestId'), next)],
    plugins: [events(), schedule()],
    logger,
  }
}

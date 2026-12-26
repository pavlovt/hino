// The Workers that `pnpm test:workers` runs on workerd. One file: the variable `CASE` says which app.
import net from 'node:net'
import {
  App,
  BodyLimit,
  type CanActivate,
  Controller,
  clientAddress,
  createConfig,
  createToken,
  type ExecutionContext,
  Get,
  Injectable,
  type Input,
  inject,
  Logger,
  type OnRequestEnd,
  Post,
  Scope,
  Sse,
  UseGuards,
} from 'hinojs'
import {
  Bindings,
  type CreateWorkerOptions,
  cloudflareQueues,
  createWorker,
  type QueueBinding,
  type WorkerExports,
} from 'hinojs/cloudflare'
import { createEvent, EventBus, events, memoryTransport, OnEvent } from 'hinojs/events'
import { Idempotent, idempotency, memoryStore } from 'hinojs/idempotency'
import { memoryStore as lockStore, locks } from 'hinojs/lock'
import { Mailer, mail } from 'hinojs/mail'
import { openapi } from 'hinojs/openapi'
import {
  Consume,
  createQueue,
  type JobContext,
  JobFailed,
  Queues,
  queues,
  UnrecoverableJobError,
} from 'hinojs/queue'
import { rateLimit } from 'hinojs/rate-limit'
import { Cron, Interval, memoryLock, schedule } from 'hinojs/schedule'
import { uploadParts } from 'hinojs/upload'
import { Socket, sockets } from 'hinojs/ws'
import type { Context } from 'hono'
import { contextStorage, getContext } from 'hono/context-storage'
import { requestId } from 'hono/request-id'
import { z } from 'zod'

declare global {
  namespace Cloudflare {
    interface Env {
      CASE: string
      ECHO_PORT: string
      NOTES: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> }
      JOBS: QueueBinding
      FAILED: QueueBinding
      ITSELF: { fetch(request: Request | string): Promise<Response> }
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const Config = createConfig(z.object({ API_TOKEN: z.string().min(8), LIMITS: z.string() }), {
  name: 'environment',
})
/** Read through the binding, not through `process.env`. */
const FromEnv = createConfig(z.object({ CASE: z.string() }), { source: () => ({ ...inject(Bindings) }) })

const NoteAdded = createEvent<{ id: string }>('note.added')

/** A Worker as a provider: a proxy whose every property is a method of that Worker, hooks included. */
const OtherWorker = createToken<Cloudflare.Env['ITSELF']>('OtherWorker')

let made = 0

@Injectable()
class NoteService {
  private env = inject(Bindings)
  private logger = inject(Logger)
  private bus = inject(EventBus)
  readonly number = ++made

  async add(id: string, text: string) {
    await this.env.NOTES.put(id, text)
    this.logger.info('Note added', { id })
    // Not awaited: it goes on after the answer.
    this.bus.emit(NoteAdded, { id })
  }

  find(id: string) {
    return this.env.NOTES.get(id)
  }

  @OnEvent(NoteAdded)
  async index({ id }: { id: string }) {
    await sleep(1000)
    this.logger.info('Note indexed', { id })
  }
}

const ask = (socket: net.Socket, text: string) =>
  new Promise<string>((resolve, reject) => {
    socket.once('data', (data) => resolve(String(data)))
    socket.once('error', reject)
    socket.write(text)
  })

const connect = async (port: string) => {
  const socket = net.connect(Number(port), '127.0.0.1')
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject))
  return socket
}

/** What works on Node and not here. */
@Injectable()
class KeptConnection {
  private env = inject(Bindings)
  private socket: Promise<net.Socket> | undefined

  async ask(text: string) {
    this.socket ??= connect(this.env.ECHO_PORT)
    return ask(await this.socket, text)
  }
}

/** What works on both. */
@Injectable({ scope: Scope.REQUEST })
class OwnConnection implements OnRequestEnd {
  private env = inject(Bindings)
  private logger = inject(Logger)
  private socket: Promise<net.Socket> | undefined

  async ask(text: string) {
    this.socket ??= connect(this.env.ECHO_PORT)
    return ask(await this.socket, text)
  }

  async onRequestEnd() {
    ;(await this.socket)?.destroy()
    this.logger.info('Connection closed')
  }
}

@Injectable()
class TokenGuard implements CanActivate {
  private config = inject(Config)
  canActivate(context: ExecutionContext) {
    return context.c.req.header('authorization') === `Bearer ${this.config.API_TOKEN}`
  }
}

const addNote = { body: z.object({ text: z.string().min(3) }), params: z.object({ id: z.string() }) }

@Controller('notes')
class NoteController {
  private notes = inject(NoteService)

  @Post(':id', addNote)
  async add({ params, body }: Input<typeof addNote>) {
    await this.notes.add(params.id, body.text)
    return { id: params.id }
  }

  @Get(':id')
  async one(_input: Input, c: Context) {
    return { text: await this.notes.find(c.req.param('id')!) }
  }
}

@Controller()
class TryController {
  private notes = inject(NoteService)
  private config = inject(Config)
  private fromEnv = inject(FromEnv)
  private kept = inject(KeptConnection)
  private other = inject(OtherWorker)
  private app = inject(App)
  private logger = inject(Logger)

  @Get('about')
  about(_input: Input, c: Context) {
    return {
      made: this.notes.number,
      limits: this.config.LIMITS,
      case: this.fromEnv.CASE,
      address: clientAddress(c) ?? null,
      waits: typeof c.executionCtx.waitUntil,
    }
  }

  @Get('secret')
  @UseGuards(TokenGuard)
  secret() {
    return { secret: true }
  }

  @Get('broken')
  broken() {
    throw new Error('It broke at 10.0.0.1')
  }

  @Get('kept')
  async keptOne() {
    return { answer: await this.kept.ask('kept') }
  }

  @Get('own')
  async ownOne(_input: Input, c: Context) {
    return { answer: await this.app.resolve(OwnConnection, c).ask('own') }
  }

  @Get('other')
  async otherOne() {
    return { status: (await this.other.fetch('http://other/about')).status }
  }

  @Sse()
  @Get('ticks')
  async *ticks({ signal }: Input) {
    try {
      for (let tick = 0; tick < 100 && !signal.aborted; tick++) {
        yield { tick, at: Date.now() }
        await sleep(50)
      }
    } finally {
      this.logger.info('Ticks ended', { aborted: signal.aborted })
    }
  }

  @Post('upload')
  @BodyLimit(3_000_000)
  async upload(_input: Input, c: Context) {
    const parts: Array<{ name: string; size: number }> = []
    for await (const part of uploadParts(c, { maxFileSize: 2_500_000 })) {
      if (part.kind === 'field') continue
      let size = 0
      for await (const chunk of part.stream) size += (chunk as Uint8Array).byteLength
      parts.push({ name: part.name, size })
    }
    return { parts }
  }

  @Post('raw')
  @BodyLimit(100_000)
  async raw(_input: Input, c: Context) {
    return { size: (await c.req.arrayBuffer()).byteLength }
  }

  @Post('pay')
  @Idempotent()
  async pay() {
    this.logger.info('Paid')
    return { paid: crypto.randomUUID() }
  }
}

@Controller()
class Empty {
  @Get()
  index() {
    return { ok: true }
  }
}

@Injectable()
class Jobs {
  @Cron('0 3 * * *')
  nightly() {}
  @Interval(1000)
  often() {}
}

const Mails = createQueue('mails', z.object({ to: z.string() }))

@Injectable()
class MailConsumer {
  @Consume(Mails)
  send() {}
}

@Controller('chat')
class ChatController {
  @Socket()
  open() {}
}

@Injectable()
class Pool {
  onApplicationShutdown() {}
}

const Work = createQueue('work', z.object({ kind: z.string(), at: z.number() }), {
  attempts: 3,
  backoff: 1000,
})

@Injectable()
class WorkService {
  private logger = inject(Logger)

  @Consume(Work, { concurrency: 5 })
  async run({ kind, at }: { kind: string; at: number }, job: JobContext) {
    this.logger.info(`Job ${kind}`, { id: job.id, attempt: job.attempt, after: Date.now() - at })
    if (kind === 'fails') throw new Error('It fails')
    if (kind === 'recovers' && job.attempt === 1) throw new Error('It fails once')
    if (kind === 'hopeless') throw new UnrecoverableJobError('It never works')
  }

  @OnEvent(JobFailed)
  failed({ id, attempt }: { id: string; attempt: number }) {
    this.logger.info('Job failed for good', { id, attempt })
  }

  @Cron('*/5 * * * *', { lock: true })
  often() {
    this.logger.info('Ran often')
  }

  @Cron('*/5  * * * *')
  async oftenToo() {
    await sleep(100)
    this.logger.info('Ran often too')
  }

  @Cron('0 3 * * MON-FRI')
  nightly() {
    throw new Error('The night is dark')
  }
}

@Controller('jobs')
class JobController {
  private queues = inject(Queues)
  private mailer = inject(Mailer)
  private env = inject(Bindings)

  @Post('foreign')
  async foreign() {
    await this.env.JOBS.send({ not: 'ours' })
  }

  @Post('mail')
  async mail() {
    await this.mailer.send({ to: 'ada@example.com', subject: 'Hello', text: 'Hello' })
  }

  @Post(':kind')
  add(_input: Input, c: Context) {
    const { id, delay } = c.req.query()
    const payload = { kind: c.req.param('kind')!, at: Date.now() }
    return this.queues.add(Work, payload, { ...(id && { id }), ...(delay && { delay: Number(delay) }) })
  }
}

let boots = 0

const cases: Record<string, (env: Cloudflare.Env) => CreateWorkerOptions | Promise<CreateWorkerOptions>> = {
  main: () => ({
    controllers: [NoteController, TryController],
    providers: [{ provide: OtherWorker, useFactory: () => inject(Bindings).ITSELF }],
    middleware: [requestId(), contextStorage()],
    plugins: [
      events(),
      openapi({ info: { title: 'Notes', version: '1' } }),
      idempotency({ caller: () => 'one', store: memoryStore() }),
      { name: 'request-id', logFields: () => ({ requestId: idOfRequest() }) },
    ],
    accessLog: true,
    health: true,
  }),
  schedule: () => ({ controllers: [Empty], providers: [Jobs], plugins: [schedule()] }),
  queue: () => ({ controllers: [Empty], providers: [MailConsumer], plugins: [queues()] }),
  jobs: ({ JOBS, FAILED }) => ({
    controllers: [Empty, JobController],
    providers: [WorkService],
    plugins: [
      events(),
      schedule({ lock: memoryLock() }),
      queues({
        adapter: cloudflareQueues(
          { work: JOBS, 'hinojs.mail': JOBS },
          { ids: lockStore(), maxRetries: 7, failed: FAILED },
        ),
      }),
      mail({
        from: 'app@example.com',
        transport: {
          async send({ to }) {
            console.log(JSON.stringify({ message: 'Mail sent', to: to[0]!.address }))
            return undefined
          },
        },
      }),
      {
        name: 'trace',
        aroundWork(work, run) {
          if (work.kind === 'queue.add') work.headers!.trace = 'abc'
          else if (work.kind === 'queue.job') {
            console.log(JSON.stringify({ message: 'Traced', trace: work.headers?.trace }))
          }
          return run()
        },
      },
    ],
  }),
  sockets: () => ({ controllers: [Empty, ChatController], plugins: [sockets()] }),
  events: () => ({ controllers: [Empty], plugins: [events({ transport: memoryTransport() })] }),
  warned: () => ({
    controllers: [Empty],
    providers: [Pool],
    plugins: [rateLimit({ limit: 5, window: 60_000 }), queues(), { name: 'mine', start() {} }],
  }),
  locks: () => ({ controllers: [Empty], plugins: [locks()] }),
  // The first boot fails, and takes its time.
  flaky: async () => {
    const boot = ++boots
    await sleep(100)
    if (boot === 1) throw new Error('The first boot fails')
    return {
      controllers: [Empty],
      plugins: [{ name: 'boots', setup: (app) => void app.hono.get('/boots', (c) => c.json({ boots })) }],
    }
  },
}

function idOfRequest(): string | undefined {
  try {
    return getContext<{ Variables: { requestId?: string } }>().get('requestId')
  } catch {
    return undefined
  }
}

const worker = createWorker((env) => cases[env.CASE]!(env))

export default {
  ...worker,
  async queue(batch, env, ctx) {
    if (batch.queue !== 'failed-jobs') return worker.queue(batch, env, ctx)
    for (const { body } of batch.messages) {
      console.log(JSON.stringify({ message: 'Failed job kept', copy: body }))
    }
  },
} satisfies WorkerExports

/**
 * Deployment: one image that runs as a server, as a worker and as a migration, with a Dockerfile
 * and Kubernetes manifests.
 *
 * Guide: docs/deployment.md
 *
 * Not like Nest: no `NestFactory.createMicroservice()` for the worker and no `@nestjs/terminus`. The
 * server and the worker are two apps made from the same files: one lists the controllers, the other
 * the consumers.
 */
import { eq } from 'drizzle-orm'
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
} from 'hinojs'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { bullmq } from 'hinojs/queue/bullmq'
import { z } from 'zod'
import { type Environment, readEnvironment } from './config.js'
import { Database } from './database.js'
import { texts } from './schema.js'

export const WordCount = createQueue('word-count', z.object({ id: z.uuid() }), { attempts: 5 })

const addText = {
  body: z.object({ text: z.string().max(10_000) }),
  response: z.object({ id: z.uuid() }),
}
const getText = {
  params: z.object({ id: z.uuid() }),
  response: z.object({ id: z.uuid(), words: z.number().nullable() }),
}

// Open to everyone, to keep the example small: an id cannot be guessed, and the text is not given back.
@Controller('texts')
export class TextController {
  private db = inject(Database).db
  private queues = inject(Queues)

  @Post('', addText)
  @HttpCode(202)
  async add({ body }: Input<typeof addText>) {
    const [row] = await this.db.insert(texts).values(body).returning({ id: texts.id })
    // A process that dies between these two lines leaves a text that nobody counts. Where that
    // matters, the outbox stores the job in the transaction of the data: docs/outbox.md. Without it the
    // request also fails while Redis is gone, though the text is stored.
    await this.queues.add(WordCount, { id: row!.id })
    return { id: row!.id }
  }

  @Get(':id', getText)
  async get({ params }: Input<typeof getText>) {
    const [row] = await this.db.select().from(texts).where(eq(texts.id, params.id))
    if (!row) throw new NotFoundException('No such text')
    return row
  }
}

@Injectable()
export class Counter {
  private db = inject(Database).db

  // A job may run twice, when its worker is killed before it could say that the job is done. This
  // one then writes the same number again.
  @Consume(WordCount, { concurrency: 5 })
  async count({ id }: { id: string }) {
    const [row] = await this.db.select().from(texts).where(eq(texts.id, id))
    if (!row) return
    const words = row.text.split(/\s+/).filter(Boolean).length
    await this.db.update(texts).set({ words }).where(eq(texts.id, id))
  }
}

/** Both have the two endpoints that the probes ask: GET /health/live and GET /health/ready. */
const health = { live: true, ready: true, timeout: 2_000 }

/** The server: it adds jobs and runs none. */
export const options = {
  controllers: [TextController],
  providers: [Database],
  health,
} satisfies AppOptions

/** The worker: it runs jobs, and has no routes but the health endpoints. */
export const workerOptions = {
  providers: [Database, Counter],
  health,
} satisfies AppOptions

const queue = (env: Environment) => queues({ adapter: bullmq({ connection: { url: env.REDIS_URL } }) })

export const buildApp = (env = readEnvironment()) =>
  createApp({ ...options, trustProxy: env.TRUST_PROXY, plugins: [queue(env)] })

export const buildWorker = (env = readEnvironment()) => createApp({ ...workerOptions, plugins: [queue(env)] })

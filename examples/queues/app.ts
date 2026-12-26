/**
 * Queues: do work after the response, with retries, and be told when a job failed for good,
 * with a limit on who may add jobs.
 *
 * Guide: docs/queues.md
 *
 * Not like Nest: no `BullModule.registerQueue()`, no `@InjectQueue('emails')`, no
 * `@Processor` class with `@Process` methods. A queue is a typed constant from
 * `createQueue`; `Queues.add` stores a job and `@Consume(queue)` on a method runs it. The
 * default adapter keeps jobs in memory; `hinojs/queue/bullmq` keeps them in Redis.
 */
import {
  type AppOptions,
  Controller,
  createApp,
  HttpCode,
  Injectable,
  type Input,
  inject,
  Post,
} from 'hinojs'
import { events, OnEvent } from 'hinojs/events'
import {
  Consume,
  createQueue,
  type FailedJobEvent,
  type JobContext,
  JobFailed,
  Queues,
  queues,
  UnrecoverableJobError,
} from 'hinojs/queue'
import { RateLimit, rateLimit } from 'hinojs/rate-limit'
import { z } from 'zod'

const Email = z.object({ to: z.email(), template: z.enum(['invite', 'receipt']) })

// The schema checks the payload when a job is added and again when it is consumed.
export const Emails = createQueue('emails', Email, { attempts: 3, backoff: 10 })

@Injectable()
export class Smtp {
  readonly delivered: string[] = []
  failuresLeft = 0

  async send(to: string, template: string) {
    if (this.failuresLeft-- > 0) throw new Error('SMTP timeout')
    this.delivered.push(`${template} to ${to}`)
  }
}

@Injectable()
export class Mailer {
  private smtp = inject(Smtp)

  // Throwing fails the attempt, and the job is tried again until `attempts` is used up.
  @Consume(Emails, { concurrency: 5 })
  async send(email: z.infer<typeof Email>, job: JobContext) {
    if (email.to.endsWith('@blocked.example')) {
      throw new UnrecoverableJobError(`${email.to} is blocked`) // trying again cannot help
    }
    await this.smtp.send(email.to, `${email.template} (attempt ${job.attempt})`)
  }
}

/** A job that used up its attempts, or cannot succeed. Stands for an alert to a person. */
@Injectable()
export class Alerts {
  readonly failed: string[] = []

  @OnEvent(JobFailed)
  onFailed(job: FailedJobEvent) {
    // Not the payload: it has an address in it.
    this.failed.push(`${job.queue} job ${job.id} after attempt ${job.attempt}`)
  }
}

const invite = { body: z.object({ email: z.email() }) }

// Anyone can call this and it sends mail to any address they name: without a limit it is a
// tool for spam. Five an hour from one address. Behind a proxy, set `trustProxy`.
@Controller('invites')
@RateLimit({ limit: 5, window: 3_600_000, key: 'address' })
export class InviteController {
  private queues = inject(Queues)

  @Post('', invite)
  @HttpCode(202)
  async create({ body }: Input<typeof invite>) {
    await this.queues.add(Emails, { to: body.email, template: 'invite' })
    return { queued: true }
  }
}

export const options = {
  controllers: [InviteController],
  // With events(), a failed job is an event; without it, it is only logged.
  plugins: [events(), queues(), rateLimit({ limit: 100, window: 60_000 })],
  // Nothing injects a consumer, so list it. A process that lists no consumer only adds jobs.
  providers: [Mailer, Alerts],
} satisfies AppOptions

export const buildApp = () => createApp(options)

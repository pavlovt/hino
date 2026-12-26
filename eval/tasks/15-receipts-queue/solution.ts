import {
  Controller,
  createApp,
  createToken,
  Get,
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
import { z } from 'zod'

export interface Deps {
  deliver(receipt: { order: string; email: string; attempt: number }): Promise<string>
}
const Post_ = createToken<Deps>('Post')

const Receipt = z.object({ order: z.string().min(1), email: z.email() })
const Receipts = createQueue('receipts', Receipt, { attempts: 4, backoff: 20 })

@Injectable()
class Courier {
  private post = inject(Post_)
  readonly failed: { order: string; attempts: number }[] = []

  @Consume(Receipts, { concurrency: 3 })
  async deliver(receipt: z.infer<typeof Receipt>, job: JobContext) {
    const result = await this.post.deliver({ ...receipt, attempt: job.attempt })
    if (result === 'blocked')
      throw new UnrecoverableJobError(`The address of order ${receipt.order} is blocked`)
  }
  @OnEvent(JobFailed)
  onFailed(job: FailedJobEvent) {
    const { order } = job.payload as z.infer<typeof Receipt>
    this.failed.push({ order, attempts: job.attempt })
  }
}

const send = { body: Receipt }

@Controller('receipts')
class ReceiptController {
  private queues = inject(Queues)
  private courier = inject(Courier)

  @Post('', send)
  @HttpCode(202)
  async send({ body }: Input<typeof send>) {
    await this.queues.add(Receipts, body)
    return { queued: true }
  }
  @Get('failed')
  failed() {
    return this.courier.failed
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [ReceiptController],
    providers: [{ provide: Post_, useValue: deps }],
    plugins: [queues(), events()],
  })
}

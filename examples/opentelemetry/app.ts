/**
 * OpenTelemetry: a trace from a request through a queue to the consumer, with a span of the
 * app's own, metrics, and the trace's id in each log line.
 *
 * Guide: docs/opentelemetry.md
 *
 * Not like Nest: no `nestjs-otel` module and no `@Span()` decorator. `otel()` in `plugins` makes
 * the spans for requests, jobs, schedules and events, and a span of your own is a call to
 * `@opentelemetry/api`. The SDK, which sends them somewhere, is started in `telemetry.ts`.
 */
import { SpanStatusCode, trace } from '@opentelemetry/api'
import {
  type AppOptions,
  Controller,
  createApp,
  HttpCode,
  Injectable,
  type Input,
  inject,
  Logger,
  Post,
} from 'hinojs'
import { otel } from 'hinojs/otel'
import { Consume, createQueue, Queues, queues } from 'hinojs/queue'
import { z } from 'zod'

const Receipt = z.object({ order: z.string() })
export const Receipts = createQueue('receipts', Receipt, { attempts: 3 })

const tracer = trace.getTracer('shop')

@Injectable()
export class Payments {
  // A span of the app's own. It is a child of the request's, because that one is active here.
  charge(order: string): Promise<string> {
    return tracer.startActiveSpan('charge card', async (span) => {
      try {
        if (order === 'declined') throw new Error('The card was declined')
        span.setAttribute('shop.payment.provider', 'test')
        return `payment-${order}`
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR })
        throw error
      } finally {
        span.end()
      }
    })
  }
}

const pay = { params: z.object({ order: z.string() }) }

@Controller('orders')
export class OrderController {
  private payments = inject(Payments)
  private queues = inject(Queues)

  @Post(':order/pay', pay)
  @HttpCode(202)
  async pay({ params }: Input<typeof pay>) {
    const payment = await this.payments.charge(params.order)
    // The trace goes with the job, beside its payload.
    await this.queues.add(Receipts, { order: params.order })
    return { payment }
  }
}

@Injectable()
export class ReceiptSender {
  private log = inject(Logger)

  @Consume(Receipts)
  send(receipt: z.infer<typeof Receipt>) {
    // The line has `trace_id` and `span_id`: the trace is that of the request which paid.
    this.log.info('Receipt sent', { order: receipt.order })
  }
}

export const options = {
  controllers: [OrderController],
  providers: [ReceiptSender],
  accessLog: true,
  // `clientAddress` puts the caller's address on the span: personal data, so it is off by default.
  plugins: [otel({ clientAddress: true }), queues()],
} satisfies AppOptions

export const buildApp = () => createApp(options)

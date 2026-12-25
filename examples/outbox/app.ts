/**
 * The outbox: `hinojs/outbox`. An order, the job that writes its receipt and the event that
 * tells of it are stored in one transaction, and sent after the commit. A crash in between loses
 * nothing, so a message may come twice, and the consumer does its work once.
 *
 * Guide: docs/outbox.md. The queue alone: examples/queues. The repositories: examples/repository.
 *
 * Not like Nest: no library and no `@OutboxEvent()` entity to write. `inject(Outbox).add()` is
 * `queues.add()` for use inside `transaction()`, and the plugin sends what was committed.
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
import { createEvent, events, OnEvent } from 'hinojs/events'
import { Outbox, outbox } from 'hinojs/outbox'
import { Consume, createQueue, type JobContext, type QueueAdapter, queues } from 'hinojs/queue'
import { z } from 'zod'
import { Database, Repository } from './database.js'
import { handledMessages, outboxMessages } from './schema.js'

export const Receipts = createQueue('receipts', z.object({ orderId: z.number() }), { attempts: 5 })
export const OrderPlaced = createEvent<{ orderId: number; sku: string }>('order.placed')

const place = { body: z.object({ email: z.email(), sku: z.string().min(1) }) }

@Injectable()
export class OrderService extends Repository('orders') {
  private outbox = inject(Outbox)

  place(input: { email: string; sku: string }) {
    return this.transaction(async () => {
      const order = await this.insert(input)
      // Rows in the same transaction: with the order, or not at all.
      await this.outbox.add(Receipts, { orderId: order.id })
      await this.outbox.emit(OrderPlaced, { orderId: order.id, sku: order.sku })
      return order
    })
  }
}

@Injectable()
export class ReceiptService extends Repository('receipts', { key: 'orderId' }) {
  private orders = inject(OrderService)

  @Consume(Receipts)
  write({ orderId }: { orderId: number }, job: JobContext) {
    return this.transaction(async () => {
      // The id is the same each time this message comes. The insert is part of the transaction:
      // if the work fails, the message counts as not done.
      const first = await this.db
        .insert(handledMessages)
        .values({ id: job.id })
        .onConflictDoNothing()
        .returning()
      if (first.length === 0) return
      const order = await this.orders.getById(orderId)
      await this.insert({ orderId, text: `${order.sku} for ${order.email}` })
    })
  }
}

@Injectable()
export class Bestsellers {
  readonly sold = new Map<string, number>()

  // Counts in memory, so a second count after a crash does no harm.
  @OnEvent(OrderPlaced)
  count({ sku }: { sku: string }) {
    this.sold.set(sku, (this.sold.get(sku) ?? 0) + 1)
  }
}

@Controller('orders')
export class OrderController {
  private orders = inject(OrderService)

  @Post('', place)
  @HttpCode(202)
  place({ body }: Input<typeof place>) {
    return this.orders.place(body)
  }
}

/** Without an adapter the jobs are in memory: once sent, a restart loses them. */
export const options = (adapter?: QueueAdapter) =>
  ({
    controllers: [OrderController],
    providers: [ReceiptService, Bestsellers],
    plugins: [
      queues(adapter ? { adapter } : {}),
      events(),
      outbox({ database: Database, table: outboxMessages }),
    ],
    health: true,
  }) satisfies AppOptions

export const buildApp = (adapter?: QueueAdapter) => createApp(options(adapter))

/**
 * SQLite with hinojs/drizzle/sqlite: repositories, a transaction that takes the last seat once, a
 * version against lost edits, pages by cursor, a job in the outbox, and no database server.
 *
 * A transaction has the database to itself, so what it reads cannot change before it writes. It
 * also makes every other query wait: keep what is slow and is not the database outside of it.
 *
 * Guide: docs/repositories.md#sqlite. The same on PostgreSQL: examples/repository and examples/outbox.
 *
 * Not like Nest: no `TypeOrmModule.forRoot({ type: 'sqlite' })` and no `@InjectRepository()`. The
 * base class comes from `defineDatabase()` in database.ts.
 */
import { createSelectSchema } from 'drizzle-orm/zod'
import {
  type AppOptions,
  ConflictException,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Patch,
  Post,
  type Provider,
} from 'hinojs'
import { databaseErrors } from 'hinojs/drizzle/sqlite'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { Outbox, outbox } from 'hinojs/outbox'
import { Consume, createQueue, type QueueAdapter, queues } from 'hinojs/queue'
import { z } from 'zod'
import { Database, Repository } from './database.js'
import { bookings, outboxMessages, workshops } from './schema.js'

export const Confirmations = createQueue('confirmations', z.object({ bookingId: z.number() }), {
  attempts: 5,
})

const Workshop = createSelectSchema(workshops)
const Booking = createSelectSchema(bookings)
const byId = z.object({ id: z.coerce.number().int().positive() })

const open = {
  body: z.object({ title: z.string().min(1), seats: z.number().int().positive() }),
  response: Workshop,
}
const listWorkshops = { query: pageQuery({ default: 20, max: 50 }), response: pageOf(Workshop) }
// An edit says which version it read. If someone else changed the workshop since, it is a 409.
const rename = {
  params: byId,
  body: z.object({ title: z.string().min(1), version: z.number().int() }),
  response: Workshop,
}
const book = { params: byId, body: z.object({ email: z.email() }), response: Booking }

@Injectable()
export class WorkshopService extends Repository('workshops', { version: 'version' }) {}

@Injectable()
export class BookingService extends Repository('bookings') {
  private workshops = inject(WorkshopService)
  private outbox = inject(Outbox)

  book(workshopId: number, email: string) {
    return this.transaction(async () => {
      // Nobody else writes until the transaction ends, so two cannot both get the last seat.
      const { seats } = await this.workshops.getById(workshopId)
      if ((await this.count({ workshopId })) >= seats) throw new ConflictException('The workshop is full')
      const booking = await this.insert({ workshopId, email })
      // A row in the same transaction: with the booking, or not at all.
      await this.outbox.add(Confirmations, { bookingId: booking.id })
      return booking
    })
  }

  @Consume(Confirmations)
  async confirm({ bookingId }: { bookingId: number }) {
    // A message is sent at least once. The second time finds the row confirmed, and changes nothing.
    await this.updateMany({ id: bookingId, confirmedAt: { isNull: true } }, { confirmedAt: new Date() })
  }
}

@Controller('workshops')
export class WorkshopController {
  private workshops = inject(WorkshopService)
  private bookings = inject(BookingService)

  @Post('', open)
  open({ body }: Input<typeof open>) {
    return this.workshops.insert(body)
  }

  @Get('', listWorkshops)
  list({ query }: Input<typeof listWorkshops>) {
    return this.workshops.paginate({ ...query, orderBy: 'title' })
  }

  @Patch(':id', rename)
  async rename({ params, body }: Input<typeof rename>) {
    const { title, version } = body
    const workshop = await this.workshops.update(params.id, { title }, { version })
    if (!workshop) throw new NotFoundException('No such workshop')
    return workshop
  }

  @Post(':id/bookings', book)
  book({ params, body }: Input<typeof book>) {
    return this.bookings.book(params.id, body.email)
  }
}

/** Without an adapter the jobs are in memory: once sent, a restart loses them. */
export const options = (adapter?: QueueAdapter, providers: Provider[] = []) =>
  ({
    controllers: [WorkshopController],
    providers: [BookingService, ...providers],
    plugins: [queues(adapter ? { adapter } : {}), outbox({ database: Database, table: outboxMessages })],
    // The 409 and 503 of the database, and a message of our own for one constraint.
    mapError: databaseErrors({ bookings_workshop_email: 'This address has a seat already' }),
    health: true,
  }) satisfies AppOptions

export const buildApp = (adapter?: QueueAdapter, providers?: Provider[]) =>
  createApp(options(adapter, providers))

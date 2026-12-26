// A Worker with a database on PostgreSQL through Hyperdrive, one on D1, and files in R2, for data.workers.ts.

import { defineRelations, eq, is, sql } from 'drizzle-orm'
import { drizzle as d1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-postgres'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'
import { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import * as sqlite from 'drizzle-orm/sqlite-core'
import {
  BodyLimit,
  Controller,
  Get,
  type HealthIndicator,
  Injectable,
  type Input,
  inject,
  Logger,
  Post,
  Sse,
} from 'hinojs'
import { Bindings, cloudflareQueues, createWorker, type QueueBinding, r2Storage } from 'hinojs/cloudflare'
import { databaseErrors, defineDatabase } from 'hinojs/drizzle'
import { Mailer, mail } from 'hinojs/mail'
import { smtp } from 'hinojs/mail/smtp'
import { Outbox, outbox, outboxTable } from 'hinojs/outbox'
import { Consume, createQueue, queues } from 'hinojs/queue'
import { Cron, schedule } from 'hinojs/schedule'
import { Storage, storage } from 'hinojs/storage'
import { s3Storage } from 'hinojs/storage/s3'
import { uploadParts } from 'hinojs/upload'
import type { Context } from 'hono'

declare global {
  namespace Cloudflare {
    interface Env {
      HYPERDRIVE: { readonly connectionString: string }
      DB: Parameters<typeof d1>[0]
      FILES: any
      MAILS: QueueBinding
      SMTP: string
      S3_URL?: string
      S3_ID?: string
      S3_SECRET?: string
    }
  }
}

const accounts = pgTable('worker_accounts', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  owner: text().notNull().unique(),
  balance: integer().notNull().default(0),
})
const messages = outboxTable('worker_outbox')
const relations = defineRelations({ accounts, messages })

/** How often a connection was made. */
let connected = 0

// As on Node: nothing here knows of requests.
const { Database, Repository } = defineDatabase(relations, () => {
  connected++
  return drizzle(inject(Bindings).HYPERDRIVE.connectionString, { relations })
})

const Mail = createQueue<{ to: string }>('mails')

@Injectable()
class AccountService extends Repository('accounts') {
  private outbox = inject(Outbox)
  private logger = inject(Logger)

  open(owner: string, fail = false) {
    return this.transaction(async () => {
      const account = await this.insert({ owner })
      this.afterCommit(() => this.logger.info('Account opened', { owner }))
      await this.outbox.add(Mail, { to: owner })
      if (fail) throw new Error('No account today')
      return account
    })
  }

  /** Reads, waits and writes: two at a time would lose a change without the lock. */
  addOne(id: number) {
    return this.transaction(async () => {
      const { balance } = await this.getById(id, { lock: 'update' })
      return this.update(id, { balance: balance + 1 })
    })
  }

  /** Refused by PostgreSQL when two run at one time, and then run again. */
  addOneSerializable(id: number) {
    return this.transaction(
      async () => {
        const { balance } = await this.getById(id)
        await this.db.execute(sql`select pg_sleep(0.05)`)
        return this.update(id, { balance: balance + 1 })
      },
      { isolationLevel: 'serializable', retry: 10 },
    )
  }
}

@Controller('accounts')
class AccountController {
  private accounts = inject(AccountService)
  private database = inject(Database)

  @Post('setup')
  async setup() {
    for (const statement of [
      sql`drop table if exists worker_accounts, worker_outbox`,
      sql`create table worker_accounts (id integer primary key generated always as identity,
        owner text not null unique, balance integer not null default 0)`,
      sql`create table worker_outbox (id bigint primary key generated always as identity, message_id text not null,
        kind text not null, name text not null, payload text, options text not null, attempts integer not null default 0,
        tried boolean not null default false, created_at timestamptz not null default now(),
        due_at timestamptz not null default now())`,
    ]) {
      await this.database.root.execute(statement)
    }
    return {}
  }

  @Get('connections')
  connections() {
    return { connected }
  }

  @Get()
  list({ query }: Input) {
    return this.accounts.paginate({ limit: 2, cursor: query.cursor as string | undefined, total: true })
  }

  @Post('open/:owner')
  open({ params, query }: Input) {
    return this.accounts.open(params.owner as string, query.fail !== undefined)
  }

  @Post(':id/add')
  add({ params, query }: Input) {
    const id = Number(params.id)
    return query.serializable === undefined ? this.accounts.addOne(id) : this.accounts.addOneSerializable(id)
  }

  @Get('one/:id')
  one({ params }: Input) {
    return this.accounts.getById(Number(params.id))
  }

  @Get('parallel')
  async parallel() {
    const counts = await Promise.all(Array.from({ length: 20 }, () => this.accounts.count()))
    return { counts: new Set(counts).size }
  }

  /** Reads the database after the answer has begun. */
  @Sse()
  @Get('stream')
  async *stream() {
    for (let i = 0; i < 3; i++) {
      yield { count: await this.accounts.count() }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  @Get('later')
  later() {
    this.accounts.afterCommit(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200))
      await this.accounts.upsert({ owner: 'later' }, { target: 'owner' })
    })
    return {}
  }
}

/** Keeps what it took at boot, as the guides show it for Node. */
@Injectable()
class KeptService {
  private db = inject(Database).db
  private root = inject(Database).root
  private table = inject(Database).db.query.accounts
  private select = inject(Database).db.select
  private database = inject(Database)

  async read() {
    const rows = await this.db.select().from(accounts)
    const again = await this.select().from(accounts)
    const { rowCount } = (await this.root.execute(sql`select * from worker_accounts`)) as any
    const found = await this.table.findMany()
    const nested = await this.db.transaction((tx) => tx.select().from(accounts))
    return [rows, again, found, nested].every(({ length }) => length === rowCount) && rowCount > 0
  }

  /** What is kept is the connection beside the transaction, as on Node, and `database.db` is in it. */
  inTransaction(owner: string) {
    return this.database
      .transaction(async () => {
        await this.database.db.insert(accounts).values({ owner })
        const inside = await this.database.db.$count(accounts, eq(accounts.owner, owner))
        const beside = await this.db.$count(accounts, eq(accounts.owner, owner))
        throw Object.assign(new Error('back'), {
          counts: { inside, beside, isDrizzle: is(this.db, PgAsyncDatabase) },
        })
      })
      .catch((error) => error.counts ?? Promise.reject(error))
  }
}

@Controller('kept')
class KeptController {
  private kept = inject(KeptService)
  private mailer = inject(Mailer)
  /** Holds connections, and stays for all requests. */
  private transport = smtp({ url: inject(Bindings).SMTP, plaintext: true })

  @Get()
  async read() {
    return { ok: await this.kept.read() }
  }

  @Get('transaction/:owner')
  inTransaction({ params }: Input) {
    return this.kept.inTransaction(params.owner as string)
  }

  @Post('smtp')
  async smtp() {
    const [from, to] = [{ address: 'shop@example.com' }, { address: 'ada@example.com' }]
    await this.transport.send({
      messageId: '<1@example.com>',
      from,
      to: [to],
      subject: 'Hi',
      text: 'Hi',
    } as never)
    return {}
  }

  @Post('mail')
  async mail() {
    await this.mailer.send({ to: 'ada@example.com', subject: 'Hello', text: 'Hello' })
    return {}
  }
}

@Injectable()
class Jobs {
  private outbox = inject(Outbox)
  private accounts = inject(AccountService)
  private logger = inject(Logger)

  @Cron('*/5 * * * *')
  flush() {
    return this.outbox.flush()
  }

  @Consume(Mail)
  async send({ to }: { to: string }) {
    this.logger.info('Mail sent', { to, accounts: await this.accounts.count() })
  }
}

const notes = sqlite.sqliteTable('notes', {
  id: sqlite.integer().primaryKey({ autoIncrement: true }),
  text: sqlite.text().notNull(),
})

/** D1 with Drizzle itself. The binding is no connection, so a singleton may keep it. */
@Injectable()
class NoteService implements HealthIndicator {
  private db = d1(inject(Bindings).DB)

  async setup() {
    await this.db.run(sql`drop table if exists notes`)
    await this.db.run(sql`create table notes (id integer primary key autoincrement, text text not null)`)
  }

  async add(text: string) {
    const [note] = await this.db.insert(notes).values({ text }).returning()
    return note
  }

  find(id: number) {
    return this.db.select().from(notes).where(eq(notes.id, id)).get()
  }

  /** All or nothing: D1 has `batch()` and no transactions. */
  addTwo(first: string, second: string | null) {
    return this.db.batch([
      this.db.insert(notes).values({ text: first }),
      this.db.insert(notes).values({ text: second as string }),
    ])
  }

  count() {
    return this.db.$count(notes)
  }

  async checkHealth() {
    await this.db.run(sql`select 1`)
  }
}

@Controller('notes')
class NoteController {
  private notes = inject(NoteService)

  @Post('setup')
  async setup() {
    await this.notes.setup()
    return {}
  }

  @Post()
  async add() {
    const note = await this.notes.add('hello')
    const failed = await this.notes.addTwo('a', null).then(
      () => false,
      () => true,
    )
    return { note: await this.notes.find(note!.id), failed, count: await this.notes.count() }
  }
}

@Controller('files')
class FileController {
  private files = inject(Storage)

  @Post(':name')
  @BodyLimit(50_000_000)
  async upload({ params }: Input, c: Context) {
    for await (const part of uploadParts(c, { maxFileSize: 30_000_000 })) {
      if (part.kind === 'file') await this.files.put(`up/${params.name}`, part.stream)
    }
    return {}
  }

  @Get(':name')
  async download({ params }: Input) {
    const file = await this.files.get(`up/${params.name}`)
    return file && new Response(file.stream, { headers: { 'content-type': file.contentType } })
  }
}

const app = createWorker((env) => ({
  health: true,
  controllers: [KeptController, AccountController, NoteController, FileController],
  providers: [Database, KeptService, AccountService, Jobs, NoteService],
  plugins: [
    { name: 'errors', mapError: databaseErrors() },
    queues({
      adapter: cloudflareQueues(
        { mails: env.MAILS, 'hinojs.mail': env.MAILS },
        { ids: false, maxRetries: 7 },
      ),
    }),
    outbox({ database: Database, table: messages }),
    schedule(),
    mail({ from: 'shop@example.com', transport: smtp({ url: env.SMTP, plaintext: true }) }),
    storage({
      adapter: env.S3_URL
        ? s3Storage({
            url: env.S3_URL,
            region: 'us-east-1',
            accessKeyId: env.S3_ID!,
            secretAccessKey: env.S3_SECRET!,
          })
        : r2Storage(env.FILES),
    }),
  ],
}))

const uploads = new Map<string, any>()

/** The bucket, for `r2Storage` in the test. */
async function bucket(request: Request, files: any): Promise<Response> {
  const { searchParams } = new URL(request.url)
  const [method, key = '', type, id = '', part] = searchParams.getAll('a')
  const options = { httpMetadata: { contentType: type } }
  const bytes = () => request.arrayBuffer()
  if (method === 'put') await files.put(key, await bytes(), options)
  else if (method === 'delete') await files.delete(key)
  else if (method === 'open') {
    const upload = await files.createMultipartUpload(key, options)
    uploads.set(upload.uploadId, upload)
    return Response.json(upload.uploadId)
  } else if (method === 'part')
    return Response.json(await uploads.get(id).uploadPart(Number(part), await bytes()))
  else if (method === 'complete') await uploads.get(id).complete(await request.json())
  else if (method === 'abort') await uploads.get(id).abort()
  else if (method === 'get') {
    const file = await files.get(key)
    if (!file) return new Response(null, { status: 404 })
    const headers = { 'x-size': String(file.size), 'x-type': file.httpMetadata.contentType }
    return new Response(file.body, { headers })
  }
  return Response.json(null)
}

export default {
  ...app,
  fetch: (request: Request, env: Cloudflare.Env, ctx: any) =>
    new URL(request.url).pathname === '/_r2' ? bucket(request, env.FILES) : app.fetch(request, env, ctx),
}

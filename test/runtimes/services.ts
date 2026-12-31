/** What needs a PostgreSQL at `POSTGRES_URL` or an S3 server at `S3_ENDPOINT`: the outbox and s3Storage. */
import { AwsClient } from 'aws4fetch'
import { defineRelations, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createApp } from 'hinojs'
import { defineDatabase } from 'hinojs/drizzle'
import { Outbox, outbox, outboxTable } from 'hinojs/outbox'
import { Consume, createQueue, queues } from 'hinojs/queue'
import { Storage, storage } from 'hinojs/storage'
import { s3Storage } from 'hinojs/storage/s3'
import { check, equal, pause } from './report.js'

const off = { logger: false as const }
// One table for each run: every runtime has the same database.
const table = `outbox_${Date.now()}`
const messages = outboxTable(table)
const relations = defineRelations({ messages })
const { Database } = defineDatabase(relations, () =>
  drizzle({ connection: process.env.POSTGRES_URL!, relations }),
)

const Mails = createQueue<{ sku: string }>('mails')
const sent: string[] = []
class Consumer {
  @Consume(Mails)
  run(payload: { sku: string }) {
    sent.push(payload.sku)
  }
}

await check('use hinojs/outbox on PostgreSQL: sent after the commit, not after a rollback', async () => {
  const app = await createApp({
    providers: [Database, Consumer],
    plugins: [queues(), outbox({ database: Database, table: messages })],
    ...off,
  })
  const database = app.get(Database)
  await database.db.execute(
    sql.raw(`create table ${table} (id bigint primary key generated always as identity,
      message_id text not null, kind text not null, name text not null, payload text, options text not null,
      attempts integer not null default 0, tried boolean not null default false,
      created_at timestamptz not null default now(), due_at timestamptz not null default now())`),
  )
  const box = app.get(Outbox)
  await database
    .transaction(async () => {
      await box.add(Mails, { sku: 'rolled back' })
      throw new Error('no')
    })
    .catch(() => {})
  await database.transaction(() => box.add(Mails, { sku: 'kept' }))
  for (let i = 0; i < 300 && sent.length === 0; i++) await pause(20)
  equal(sent, ['kept'])
  await app.close()
})

// Outside of a check, which has 20 seconds: the server can take longer than that to start.
const accessKeyId = process.env.S3_ACCESS_KEY_ID!
const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY!
const url = `${process.env.S3_ENDPOINT}/hino-runtimes-${Date.now()}`
const admin = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'us-east-1' })
let made = 0
for (let i = 0; i < 1200 && made !== 200; i++) {
  made = await admin.fetch(url, { method: 'PUT' }).then(
    (response) => response.status,
    () => 0,
  )
  if (made !== 200) await pause(100)
}
await check('use hinojs/storage/s3: put, get, a multipart stream, delete', async () => {
  equal(made, 200, 'the status of the new bucket')
  const app = await createApp({
    plugins: [
      storage({
        adapter: s3Storage({ url, region: 'us-east-1', accessKeyId, secretAccessKey, allowHttp: true }),
      }),
    ],
    ...off,
  })
  const files = app.get(Storage)
  await files.put('a.txt', 'kept', { contentType: 'text/plain' })
  equal(await new Response((await files.get('a.txt'))!.stream as never).text(), 'kept')
  const size = 9 * 1024 * 1024
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 9; i++) controller.enqueue(new Uint8Array(1024 * 1024).fill(i))
      controller.close()
    },
  })
  await files.put('big', stream, { contentType: 'application/octet-stream' })
  equal((await new Response((await files.get('big'))!.stream as never).arrayBuffer()).byteLength, size)
  await files.delete('a.txt')
  equal((await files.get('a.txt')) ?? null, null)
  await app.close()
})

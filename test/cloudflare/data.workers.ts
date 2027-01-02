// Where a Worker keeps its data: PostgreSQL through Hyperdrive, D1 and R2, on workerd.
// PostgreSQL needs a server: POSTGRES_URL=postgres://postgres:hino@127.0.0.1:5432/postgres pnpm test:workers
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { AwsClient } from 'aws4fetch'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { type R2BucketBinding, r2Storage } from '../../src/cloudflare/index.js'
import { Storage } from '../../src/storage/index.js'
import { smtpServer } from '../mail/smtp-server.js'
import { storageContract } from '../storage/contract.js'
import { root, whole } from './harness.js'

const postgres = process.env.POSTGRES_URL
/** A server that speaks S3, as R2 does at its own address. The one of test/s3/storage.test.ts. */
const s3 = process.env.S3_ENDPOINT && {
  S3_URL: `${process.env.S3_ENDPOINT}/hino-workers-${Date.now()}`,
  S3_ID: process.env.S3_ACCESS_KEY_ID ?? '',
  S3_SECRET: process.env.S3_SECRET_ACCESS_KEY ?? '',
}

const NOWHERE = 'postgres://a:b@127.0.0.1:1/none'

const worker = (name: string, vars: Record<string, string> = {}, database = postgres ?? NOWHERE) => ({
  config: {
    name,
    main: name === 'auth' ? 'auth.fixture.ts' : 'data.fixture.ts',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    vars,
    // Nothing connects before the first query.
    hyperdrive: [
      {
        binding: 'HYPERDRIVE',
        id: 'db',
        localConnectionString: database,
      },
    ],
    d1_databases: [{ binding: 'DB', database_name: 'notes', database_id: 'notes' }],
    r2_buckets: [{ binding: 'FILES', bucket_name: 'files' }],
    triggers: { crons: ['*/5 * * * *'] },
    queues: {
      producers: [{ binding: 'MAILS', queue: `mails-${name}` }],
      consumers: [{ queue: `mails-${name}`, max_batch_timeout: 1, max_retries: 7 }],
    },
  },
})

let smtp: Awaited<ReturnType<typeof smtpServer>>
let server: ReturnType<typeof import('wrangler')['createTestHarness']>
const ask = (path: string, init?: RequestInit, name = 'data'): Promise<Response> =>
  whole(server.getWorker(name).fetch(`http://app.test${path}`, init as never))
const json = async (path: string, init?: RequestInit): Promise<any> => (await ask(path, init)).json()
const post = { method: 'POST' }
const logged = (message: string) =>
  server
    .getLogs()
    .map(({ message }) => message)
    .filter((line) => line.includes(message))

/** A database of its own with the tables of examples/better-auth, for it has the names of that example. */
async function authDatabase(url: string): Promise<string> {
  const query = async (at: string, statements: readonly string[]) => {
    const client = new pg.Client({ connectionString: at })
    await client.connect()
    try {
      for (const statement of statements) await client.query(statement)
    } finally {
      await client.end()
    }
  }
  await query(url, [
    'drop database if exists hino_worker_auth with (force)',
    'create database hino_worker_auth',
  ])
  const own = Object.assign(new URL(url), { pathname: '/hino_worker_auth' }).href
  const migrations = new URL('../../examples/better-auth/migrations/', import.meta.url)
  await query(
    own,
    readdirSync(migrations).map((name) => readFileSync(new URL(`${name}/migration.sql`, migrations), 'utf8')),
  )
  return own
}

beforeAll(async () => {
  const { createTestHarness } = await import('wrangler')
  smtp = await smtpServer()
  const vars = { SMTP: `smtp://127.0.0.1:${smtp.port}` }
  const workers = [worker('data', vars), ...(s3 ? [worker('s3', { ...vars, ...s3 })] : [])]
  if (postgres) workers.push(worker('auth', {}, await authDatabase(postgres)))
  server = createTestHarness({ root, workers })
  await server.listen()
  if (!s3) return
  const keys = { accessKeyId: s3.S3_ID, secretAccessKey: s3.S3_SECRET, region: 'us-east-1', service: 's3' }
  const admin = new AwsClient({ ...keys, retries: 0 })
  await vi.waitFor(
    async () => expect((await admin.fetch(s3.S3_URL, { method: 'PUT' })).status).toBe(200),
    15_000,
  )
}, 90_000)
afterAll(async () => {
  await server?.close()
  await smtp?.close()
})

describe.skipIf(!postgres)('hinojs/drizzle through Hyperdrive', () => {
  beforeAll(async () => {
    expect((await ask('/accounts/setup', post)).status).toBe(201)
  })

  it('has one connection for each request, made when it is needed', async () => {
    const before = (await json('/accounts/connections')).connected
    await Promise.all(Array.from({ length: 10 }, () => ask('/accounts')))
    expect((await json('/accounts/connections')).connected).toBe(before + 10)
  })

  it('commits or rolls back, with what waits for the commit', async () => {
    const opened = await ask('/accounts/open/ada', post)
    expect([opened.status, await opened.json()]).toEqual([201, { id: 1, owner: 'ada', balance: 0 }])
    expect((await ask('/accounts/open/bob?fail', post)).status).toBe(500)
    // Its unique column, as an error of the client.
    expect((await ask('/accounts/open/ada', post)).status).toBe(409)
    for (const owner of ['cy', 'dee']) await ask(`/accounts/open/${owner}`, post)
    await vi.waitFor(() => expect(logged('Account opened')).toHaveLength(3))
    expect(logged('Account opened').join()).not.toContain('bob')
  })

  it('has pages', async () => {
    const first = await json('/accounts')
    expect(first).toMatchObject({ total: 3, items: [{ owner: 'ada' }, { owner: 'cy' }] })
    const second = await json(`/accounts?cursor=${first.nextCursor}`)
    expect(second).toMatchObject({ items: [{ owner: 'dee' }], nextCursor: null })
  })

  it('keeps transactions of requests at one time apart', async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, () => ask('/accounts/1/add', post)))
    expect(answers.every(({ status }) => status === 201)).toBe(true)
    expect(await json('/accounts/one/1')).toMatchObject({ balance: 20 })
    await Promise.all(Array.from({ length: 3 }, () => ask('/accounts/1/add?serializable', post)))
    expect(await json('/accounts/one/1')).toMatchObject({ balance: 23 })
  })

  it('answers many queries of one request at a time, and queries after the answer began', async () => {
    expect(await json('/accounts/parallel')).toEqual({ counts: 1 })
    const events = await (await ask('/accounts/stream')).text()
    expect(events.match(/"count":3/g)).toHaveLength(3)
    await ask('/accounts/later')
    await vi.waitFor(async () => expect((await json('/accounts')).total).toBe(4), 5000)
  })

  it('may be kept in a field from the boot on', async () => {
    const answers = []
    for (let i = 0; i < 4; i++) answers.push(await json('/kept'))
    answers.push(...(await Promise.all(Array.from({ length: 10 }, () => json('/kept')))))
    expect(answers).toEqual(Array(14).fill({ ok: true }))
    const inside = await Promise.all(Array.from({ length: 6 }, (_, i) => json(`/kept/transaction/kept-${i}`)))
    expect(inside).toEqual(Array(6).fill({ inside: 1, beside: 0, isDrizzle: true }))
  })

  it('serves Better Auth over several requests', async () => {
    const auth = (path: string, body?: object, cookie = '') =>
      ask(
        path,
        {
          method: body ? 'POST' : 'GET',
          headers: { 'content-type': 'application/json', origin: 'http://app.test', cookie },
          ...(body && { body: JSON.stringify(body) }),
        },
        'auth',
      )
    const ada = { email: 'ada@example.com', password: 'a-long-password' }
    expect((await auth('/me')).status).toBe(401)
    expect((await auth('/api/auth/sign-up/email', { ...ada, name: 'Ada' })).status).toBe(200)
    expect((await auth('/api/auth/sign-in/email', { ...ada, password: 'another-one' })).status).toBe(401)
    const signedIn = await auth('/api/auth/sign-in/email', ada)
    expect(signedIn.status).toBe(200)
    const cookie = signedIn.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ')
    for (let i = 0; i < 4; i++) {
      const me = await auth('/me', undefined, cookie)
      expect([me.status, await me.json()]).toEqual([200, { email: ada.email }])
    }
    const many = await Promise.all(Array.from({ length: 8 }, () => auth('/me', undefined, cookie)))
    expect(many.map(({ status }) => status)).toEqual(Array(8).fill(200))
    expect((await auth('/api/auth/sign-out', {}, cookie)).status).toBe(200)
    expect((await auth('/me', undefined, cookie)).status).toBe(401)
  })

  it('sends what is in the outbox from a scheduled job, once', async () => {
    const flush = () =>
      server
        .getWorker('data')
        .scheduled({
          cron: '*/5 * * * *',
          scheduledTime: new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 - 75_600_000),
        })
    expect(logged('Mail sent')).toHaveLength(0)
    await flush()
    await vi.waitFor(() => expect(logged('Mail sent')).toHaveLength(3), 10_000)
    await flush()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(logged('Mail sent')).toHaveLength(3)
  })

  it('answers for its health', async () => {
    const health = await json('/health')
    expect(health).toMatchObject({ status: 'ok' })
    expect(Object.keys(health.checks)).toEqual(expect.arrayContaining(['Database', 'NoteService']))
  })
})

it('D1 works with Drizzle itself', async () => {
  await ask('/notes/setup', post)
  expect(await json('/notes', post)).toEqual({ note: { id: 1, text: 'hello' }, failed: true, count: 1 })
})

it('smtp() sends from one request after another, and from a job', async () => {
  for (let i = 0; i < 4; i++) expect((await ask('/kept/smtp', post)).status).toBe(201)
  const all = await Promise.all(Array.from({ length: 6 }, () => ask('/kept/smtp', post)))
  expect(all.map(({ status }) => status)).toEqual(Array(6).fill(201))
  expect(smtp.received).toHaveLength(10)
  expect((await ask('/kept/mail', post)).status).toBe(201)
  await vi.waitFor(() => expect(smtp.received).toHaveLength(11), 8000)
})

/** The bucket on workerd. */
const remote: R2BucketBinding = (() => {
  const call = async (a: string[], body?: Uint8Array | string) => {
    const query = new URLSearchParams(a.map((value) => ['a', value]))
    const response = await ask(`/_r2?${query}`, { method: 'POST', body: body as never })
    if (!response.ok && response.status !== 404) throw new Error(`R2: ${await response.text()}`)
    return response
  }
  return {
    put: (key, value, { httpMetadata }) => call(['put', key, httpMetadata.contentType], value),
    delete: async (key) => void (await call(['delete', key])),
    async get(key) {
      const response = await call(['get', key])
      if (response.status === 404) return null
      const contentType = response.headers.get('x-type')!
      return {
        body: response.body,
        size: Number(response.headers.get('x-size')),
        httpMetadata: { contentType },
      }
    },
    async createMultipartUpload(key, { httpMetadata }) {
      const id = (await (await call(['open', key, httpMetadata.contentType])).json()) as string
      return {
        uploadPart: async (number, value) =>
          (await call(['part', key, '', id, String(number)], value)).json() as never,
        complete: (parts) => call(['complete', key, '', id], JSON.stringify(parts)),
        abort: async () => void (await call(['abort', key, '', id])),
      }
    },
  }
})()

storageContract('r2Storage', () => r2Storage(remote))

describe('files', () => {
  const upload = async (name: string) => {
    const bytes = randomBytes(18 * 1024 * 1024)
    const form = new FormData()
    form.set('file', new File([bytes], 'a.bin'))
    const { body, headers } = new Response(form)
    const key = randomUUID()
    const sent = await ask(
      `/files/${key}`,
      { method: 'POST', body, headers, duplex: 'half' } as RequestInit,
      name,
    )
    expect(sent.status).toBe(201)
    const back = new Uint8Array(await (await ask(`/files/${key}`, undefined, name)).arrayBuffer())
    const hash = (of: Uint8Array) => createHash('sha256').update(of).digest('hex')
    expect(hash(back)).toBe(hash(bytes))
  }

  it('go from an upload to R2 and back as streams', () => upload('data'))
  it.skipIf(!s3)('go to an S3 address and back', () => upload('s3'))

  it('are sent again when R2 fails for a moment', async () => {
    const failing = (times: number) => {
      let left = times
      const once =
        <A extends unknown[], T>(call: (...args: A) => PromiseLike<T>) =>
        async (...args: A) => {
          if (left-- > 0) throw new Error('put: We encountered an internal error. (10001)')
          return call(...args)
        }
      return new Storage(
        r2Storage({
          ...remote,
          put: once(remote.put),
          async createMultipartUpload(key, options) {
            const upload = await remote.createMultipartUpload(key, options)
            return { ...upload, uploadPart: once(upload.uploadPart) }
          },
        }),
      )
    }
    for (const size of [10, 9 * 1024 * 1024]) {
      const key = randomUUID()
      await expect(failing(4).put(key, new Blob([randomBytes(size)]).stream())).rejects.toThrow('10001')
      expect(await remote.get(key)).toBeNull()
      await failing(3).put(key, new Blob([randomBytes(size)]).stream())
      expect((await remote.get(key))?.size).toBe(size)
    }
  })

  it('has no signed URLs, and says what does', async () => {
    const files = new Storage(r2Storage(remote))
    await expect(files.signDownload('a', { expiresIn: 60_000 })).rejects.toThrow('s3Storage')
    expect(() => r2Storage(undefined as never)).toThrow('r2_buckets')
  })
})

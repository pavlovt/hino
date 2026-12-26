// Measures examples/orders over HTTP: see README.md. Started by start.mjs.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, platform, release, totalmem } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import pg from 'pg'
import {
  type LoadRequest,
  type LoadVariant,
  type MeasuredServer,
  runLoad,
  startServer,
} from '../load/index.js'
import { type CpuProfile, type Groups, type ProfileShares, sharesOf } from '../load/profile.js'
import { type Storage, startServers } from './containers.js'
import { problemsOfRound, type Round, type Row, rowOf, table } from './report.js'
import { orderRequests, WRITES } from './requests.js'
import { lockServer, PREFIX, reset, ServerInUse, SIZES, seedOrders } from './seed.js'

const { values } = parseArgs({
  // `pnpm bench:orders -- --size 10000` hands on the `--` too.
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    size: { type: 'string', default: String(SIZES[0]) },
    rounds: { type: 'string', default: '5' },
    duration: { type: 'string', default: '10' },
    warmup: { type: 'string', default: '5' },
    connections: { type: 'string', default: '64' },
    rate: { type: 'string' },
    only: { type: 'string' },
    seed: { type: 'string', default: '1' },
    profile: { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    disk: { type: 'boolean', default: false },
  },
})
const number = (name: 'size' | 'rounds' | 'duration' | 'warmup' | 'connections' | 'seed', least: number) => {
  const value = Number(values[name])
  if (!Number.isFinite(value) || value < least) throw new Error(`--${name} is a number from ${least}`)
  return value
}
const settings = {
  size: number('size', 10),
  rounds: number('rounds', 0),
  /** Seconds. */
  duration: number('duration', 0.1),
  warmup: number('warmup', 0),
  connections: number('connections', 1),
  rate: values.rate === undefined ? undefined : Number(values.rate),
  seed: number('seed', 0),
}
if (settings.rate !== undefined && !(settings.rate > 0)) throw new Error('--rate is a number above 0')

const root = findRoot(dirname(fileURLToPath(import.meta.url)))
const migrations = join(root, 'examples/orders/migrations')
const secret = 'a-secret-that-only-the-benchmark-uses'
const commit = git('rev-parse', '--short', 'HEAD')
/** Not all of what runs is in the commit. */
const changed = git('status', '--porcelain') !== ''
const versions = packageVersions()
const startedAt = new Date().toISOString()

/** What has to be stopped, the last first, however the run ends. */
const cleanups: Array<() => unknown> = []
let cleaning: Promise<void> | undefined
const clean = () => {
  cleaning ??= (async () => {
    for (const cleanup of cleanups.reverse()) {
      try {
        await cleanup()
      } catch (error) {
        console.error(String(error))
      }
    }
  })()
  return cleaning
}
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => clean().then(() => process.exit(130)))

async function main(): Promise<void> {
  const { POSTGRES_URL, REDIS_URL } = process.env
  if (!POSTGRES_URL !== !REDIS_URL) throw new Error('Set both POSTGRES_URL and REDIS_URL, or neither')
  let postgres = POSTGRES_URL
  let redis = REDIS_URL
  /** Where PostgreSQL has its data. In memory a commit does not wait for a disk. */
  let storage: Storage | 'as POSTGRES_URL has it' = 'as POSTGRES_URL has it'
  let inUse = false
  if (!postgres || !redis) {
    storage = values.disk ? 'disk' : 'memory'
    ;({ postgres, redis } = await startServers(storage, (remove) => {
      // Not under a run that was quicker.
      if (!values.keep) cleanups.push(() => inUse || remove())
    }))
  }
  try {
    cleanups.push(await lockServer(postgres))
  } catch (error) {
    inUse = error instanceof ServerInUse
    throw error
  }

  const database = await seedOrders({
    server: postgres,
    orders: settings.size,
    seed: settings.seed,
    migrations,
    log: console.log,
  })
  const client = new Redis(redis)
  cleanups.push(() => client.disconnect())
  await forget(client)
  cleanups.push(() => forget(client))
  const queue = new Queue('confirm-order', { connection: { url: redis }, prefix: PREFIX })
  cleanups.push(() => queue.close())
  const db = new pg.Pool({ connectionString: database, max: 1 })
  cleanups.push(() => db.end())

  const env = { DATABASE_URL: database, REDIS_URL: redis, JWT_SECRET: secret, BENCH_PREFIX: PREFIX }
  const start = async (more: Record<string, string> = {}) => {
    const server = await startServer(new URL('./server.js', import.meta.url), { env: { ...env, ...more } })
    cleanups.push(() => server.stop())
    return server
  }
  /** Until the outbox is empty and every job is done or given up. Returns how many were given up. */
  const drained = async () => {
    const end = Date.now() + 10 * 60_000
    for (;;) {
      const { rows } = await db.query('select exists (select from outbox_messages) as waiting')
      const jobs = await queue.getJobCounts('waiting', 'active', 'delayed', 'prioritized')
      if (!rows[0].waiting && Object.values(jobs).every((count) => count === 0)) {
        const { failed = 0 } = await queue.getJobCounts('failed')
        if (failed > 0) await queue.clean(0, 0, 'failed') // the next round has its own
        return failed
      }
      if (Date.now() > end) throw new Error('The queue did not run empty in ten minutes')
      await wait(20)
    }
  }

  // Which statements each request runs, one request at a time, in a server of its own: the
  // middleware that lists them would cost time in the one that is measured.
  const lister = await start({ BENCH_LIST_STATEMENTS: '1' })
  const all = await orderRequests({
    database,
    orders: settings.size,
    secret,
    seed: settings.seed,
    nextCursor: async (variant) => {
      const response = await send(lister.url, variant)
      if (!response.ok) throw new Error(`${variant.path} answered ${response.status}`)
      return ((await response.json()) as { nextCursor: string | null }).nextCursor
    },
  })
  const statements = await statementsOf(lister, all)
  if ((await drained()) > 0) throw new Error('The job of an order fails')
  await lister.stop()
  await reset(database, settings.size)

  const names = [...all.map(({ name }) => name), 'mixed']
  const wanted = values.only?.split(',') ?? names
  const unknown = wanted.filter((name) => !names.includes(name))
  if (unknown.length > 0) throw new Error(`--only: no ${unknown.join(', ')}. There are ${names.join(', ')}`)
  const scenarios = names
    .filter((name) => wanted.includes(name))
    .map((name) => ({
      name,
      requests: name === 'mixed' ? all : all.filter((request) => request.name === name),
    }))

  const server = await start()
  const run = async (
    { requests }: { requests: LoadRequest[] },
    seconds: number,
    seed: number,
  ): Promise<Round> => {
    await server.begin()
    const load = await runLoad({
      url: server.url,
      requests,
      connections: settings.connections,
      duration: seconds * 1000,
      ...(settings.rate !== undefined && { rate: settings.rate }),
      seed,
    })
    const atEnd = await server.read()
    if (!requests.some(({ name }) => WRITES.includes(name))) return { load, atEnd, cost: atEnd }
    // The jobs of these orders are a part of what they cost.
    const from = performance.now()
    const failedJobs = await drained()
    const drain = performance.now() - from
    const cost = await server.read()
    await reset(database, settings.size)
    return { load, atEnd, cost, drain, failedJobs }
  }

  console.log(
    `\n${settings.size.toLocaleString('en-US')} orders, ${settings.connections} connections, ` +
      `${settings.rate === undefined ? 'as fast as they go' : `${settings.rate} requests per second`}, ` +
      `${settings.rounds} rounds of ${settings.duration} s, PostgreSQL's data: ${storage}\n`,
  )
  if (settings.warmup > 0) {
    for (const scenario of scenarios) await run(scenario, settings.warmup, settings.seed)
  }

  const rounds = new Map<string, Round[]>(scenarios.map(({ name }) => [name, []]))
  for (let round = 0; round < settings.rounds; round++) {
    // Every second round the other way round, so that no request always follows the same one.
    for (const scenario of round % 2 ? [...scenarios].reverse() : scenarios) {
      rounds.get(scenario.name)!.push(await run(scenario, settings.duration, settings.seed + round))
      process.stdout.write('.')
    }
  }
  if (settings.rounds > 0) console.log('\n')

  const rows: Row[] = settings.rounds > 0 ? [...rounds].map(([name, of]) => rowOf(name, of)) : []
  const folder = join(root, 'bench/results')
  const file = join(folder, `orders-${settings.size}-${startedAt.replaceAll(/[:.]/g, '-')}`)
  mkdirSync(folder, { recursive: true })

  const profiles: Record<string, ProfileShares> = {}
  const problems = new Set<string>()
  const check = (name: string, round: Round) => {
    for (const problem of problemsOfRound(round)) problems.add(`${name}: ${problem}`)
  }
  for (const [name, of] of rounds) for (const round of of) check(name, round)
  if (values.profile) {
    // Apart from the rounds: a profiler costs time.
    for (const scenario of scenarios) {
      await server.startProfile()
      const round = await run(scenario, settings.duration, settings.seed)
      const profile = (await server.stopProfile()) as CpuProfile
      check(scenario.name, round)
      writeFileSync(`${file}-${scenario.name}.cpuprofile`, JSON.stringify(profile))
      profiles[scenario.name] = sharesOf(profile, GROUPS)
    }
  }

  const result = {
    valid: problems.size === 0,
    problems: [...problems],
    date: startedAt,
    commit,
    changed,
    machine: {
      cpu: cpus()[0]?.model.trim(),
      cores: cpus().length,
      memory: totalmem(),
      system: `${platform()} ${release()}`,
    },
    versions: {
      node: process.version,
      ...versions,
      postgres: (await db.query('show server_version')).rows[0].server_version as string,
      redis: /redis_version:(\S+)/.exec(await client.info('server'))?.[1],
    },
    settings,
    storage,
    statements,
    results: rows,
    rounds: Object.fromEntries(rounds),
    profiles,
  }
  writeFileSync(`${file}.json`, `${JSON.stringify(result, null, 2)}\n`)

  if (rows.length > 0) console.log(table(rows, statements))
  for (const [name, { groups, functions }] of Object.entries(profiles)) {
    console.log(`\nCPU of ${name}, in percent`)
    console.log(`  ${groups.map((group) => `${group.name} ${group.share.toFixed(1)}`).join(', ')}`)
    for (const entry of functions.slice(0, 5)) {
      console.log(`  ${entry.share.toFixed(1).padStart(5)}  ${entry.name}  ${entry.at}`)
    }
  }
  console.log(`\nWritten to ${file}.json`)
  const late = rows.flatMap(({ generatorLate }) => generatorLate ?? [])
  if (late.length > 0) {
    const most = (get: (row: { p99: number; max: number }) => number) => Math.max(...late.map(get)).toFixed(1)
    console.log(
      `The load generator sent at most ${most(({ max }) => max)} ms late (p99 ${most(({ p99 }) => p99)}).`,
    )
  }
  const busiest = Math.max(0, ...rows.map(({ generatorBusy }) => generatorBusy))
  if (busiest > 0.8) {
    console.log(`The load generator was ${Math.round(busiest * 100)}% busy: it may have been the limit.`)
  }
  if (settings.rounds > 0 && settings.rounds < 5)
    console.log('Fewer than five rounds: not a result to publish.')
  if (!result.valid) {
    console.error(`INVALID, the times mean nothing:\n  ${[...problems].join('\n  ')}`)
    process.exitCode = 1
  }
}

/**
 * Our own code and the packages, by the path of the file. What is left is named by its package.
 */
const GROUPS: Groups = [
  { name: 'application', path: /\/examples\/orders\// },
  { name: 'measurement', path: /\/bench\/bench\// },
  { name: 'Hino', path: /\/dist\// },
  { name: 'Hono', packages: /^(hono|@hono\/.+)$/ },
  { name: 'Drizzle', packages: /^drizzle-orm$/ },
  { name: 'PostgreSQL driver', packages: /^(pg|pg-.+|postgres-.+)$/ },
  { name: 'zod', packages: /^zod$/ },
  {
    name: 'Redis and BullMQ',
    packages: /^(ioredis|@ioredis\/.+|redis-.+|standard-as-callback|denque|debug|bullmq|msgpackr)$/,
  },
]

function send(url: string, { method = 'GET', path, headers = {}, body }: LoadVariant): Promise<Response> {
  return fetch(url + path, { method, headers, ...(body !== undefined && { body }) })
}

/** The SQL of one request of each kind. The second one is taken: the first may fill the cache. */
async function statementsOf(
  server: MeasuredServer,
  requests: LoadRequest[],
): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {}
  for (const { name, status = 200, variants } of requests) {
    for (let i = 0; i < 2; i++) {
      const response = await send(server.url, variants[0]!)
      await response.arrayBuffer()
      if (response.status !== status) throw new Error(`${name} answered ${response.status}, not ${status}`)
      found[name] = await server.ask<string[]>('statements')
    }
  }
  return found
}

/** What the measured application keeps in Redis: its counts, its cache and its queue. */
async function forget(client: Redis): Promise<void> {
  for await (const keys of client.scanStream({ match: `${PREFIX}:*`, count: 1000 })) {
    if ((keys as string[]).length > 0) await client.unlink(...(keys as string[]))
  }
}

function packageVersions(): Record<string, string> {
  const versionOf = (folder: string): string =>
    JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')).version
  const names = ['hono', '@hono/node-server', 'drizzle-orm', 'pg', 'zod', 'bullmq', 'ioredis']
  return {
    hinojs: versionOf('.'),
    ...Object.fromEntries(names.map((name) => [name, versionOf(`node_modules/${name}`)])),
  }
}

function git(...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

/** This file runs from `.tmp/bench`, below the repository. */
function findRoot(folder: string): string {
  for (let at = folder; dirname(at) !== at; at = dirname(at)) {
    try {
      if (JSON.parse(readFileSync(join(at, 'package.json'), 'utf8')).name === 'hinojs') return at
    } catch {}
  }
  throw new Error('This is not in the repository of hinojs')
}

try {
  await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await clean()
}

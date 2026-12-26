// `pnpm bench:frameworks`: measures every variant. See README.md.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import pg from 'pg'
import type { MeasuredServer } from '../../load/index.js'
import { type CpuProfile, sharesOf } from '../../load/profile.js'
import { lockServer, reset, seedOrders } from '../../orders/seed.js'
import { agent } from '../contract/client.js'
import { findPostgres } from '../contract/postgres.js'
import { describe, migrations, root } from '../contract/variants.js'
import type { Group } from '../shared/run.js'
import { chooseCores, Pinning } from './cores.js'
import { gapsOf, unaskedOf } from './doubts.js'
import { busyNow, codeOf, machine, sizeOf, versionsOf } from './machine.js'
import { eventsOf, lifeOf, load, type Measurement, type StartedServer, starter } from './measure.js'
import {
  BUSY,
  connectionsOf,
  FULL,
  type Kind,
  kindsOf,
  LATENCY,
  latencyTime,
  type Measured,
  ROUNDS,
  type Settings,
  SHORT,
} from './plan.js'
import { type Answers, dataOf, type Request, requestsFor, verify, wholeList } from './requests.js'
import { type Key, Store } from './store.js'

const { values: options } = parseArgs({
  options: {
    only: { type: 'string' },
    groups: { type: 'string' },
    requests: { type: 'string' },
    kinds: { type: 'string' },
    rounds: { type: 'string' },
    duration: { type: 'string' },
    size: { type: 'string' },
    name: { type: 'string' },
    'servers-mask': { type: 'string' },
    'generators-mask': { type: 'string' },
    force: { type: 'boolean', default: false },
    redo: { type: 'boolean', default: false },
    profile: { type: 'boolean', default: false },
    short: { type: 'boolean', default: false },
    check: { type: 'boolean', default: true },
    database: { type: 'boolean', default: true },
    setup: { type: 'boolean', default: true },
  },
  allowNegative: true,
})
const number = (name: 'rounds' | 'duration' | 'size', usual: number, least: number) => {
  const value = options[name] === undefined ? usual : Number(options[name])
  if (!Number.isFinite(value) || value < least) throw new Error(`--${name} is a number from ${least}`)
  return value
}
const base = options.short ? SHORT : FULL
const settings: Settings = {
  ...base,
  rounds: number('rounds', base.rounds, 1),
  duration: number('duration', base.duration, 0.1),
  size: number('size', base.size, 1000),
}
if (options.duration !== undefined) settings.latencyDuration = settings.duration
const name = options.name ?? (options.short ? 'short' : 'final')
if (!/^[\w.-]+$/.test(name)) throw new Error('--name has letters, digits, dots and dashes')

const variants = process.env.BENCH_VARIANTS!.split(',')
/** Also those that this run does not measure. */
const allVariants = process.env.BENCH_ALL_VARIANTS!.split(',')
const descriptions = Object.fromEntries(allVariants.map((variant) => [variant, describe(variant)]))
const allMain = allVariants.filter((variant) => descriptions[variant]!.table === 'main')
const list = (value: string | undefined) => value?.split(',')
const groups = (list(options.groups) ?? ['bare', 'equal']) as Group[]
const onlyRequests = list(options.requests)
const onlyKinds = list(options.kinds)
const wantsKind = (kind: string) =>
  onlyKinds ? onlyKinds.some((only) => kind === only || kind.startsWith(`${only}-`)) : true
const wantsRequest = (request: string) => !onlyRequests || onlyRequests.includes(request)

const store = new Store(join(root, 'bench/results/frameworks', name))
const KEPT = 'run.json'
const TRIES = 3

interface Run {
  settings: Omit<Settings, 'rounds'>
  machine: ReturnType<typeof machine>
  code: ReturnType<typeof codeOf>
  /** `memory`: PostgreSQL in Docker, with its data in memory. */
  storage?: string
  postgres?: string
  /** All rows of the database, as a sum. */
  data?: string
  /** Each time that the script was started and measured something. */
  sessions: Array<{ date: string; busy: number; rounds: number; arguments: string[]; end?: string }>
}

/** Refuses to put numbers beside others that were measured in another way. */
function openRun(): Run {
  const { rounds: _, ...fixed } = settings
  const now = { settings: fixed, machine: machine(cores), code: codeOf() }
  const kept = store.read<Run>(KEPT)
  if (!kept) return { ...now, sessions: [] }
  const differences = [
    JSON.stringify(kept.settings) !== JSON.stringify(fixed) && 'the settings',
    JSON.stringify(kept.machine) !== JSON.stringify(now.machine) && 'the machine or Node',
    kept.code.code !== now.code.code && 'the code',
  ].filter(Boolean)
  if (differences.length > 0) {
    throw new Error(
      `"${name}" was measured with something else: ${differences.join(', ')}. ` +
        'Take another --name, or delete its folder in bench/results/frameworks.',
    )
  }
  return kept
}

const cores = chooseCores({ servers: options['servers-mask'], generators: options['generators-mask'] })
const run = openRun()
const busyAtStart = await busyNow()
if (busyAtStart > BUSY) {
  console.log(`This computer is ${busyAtStart.toFixed(0)}% busy with other work. That is no time to measure.`)
  if (!options.force) {
    console.log('Nothing was started or stored. To go on in spite of it: --force')
    process.exit(1)
  }
}
if (!cores.masks)
  console.log('No cores are kept apart for the servers, so a slow core may look like a slow framework')
const session: Run['sessions'][number] = {
  date: new Date().toISOString(),
  busy: busyAtStart,
  rounds: settings.rounds,
  arguments: process.argv.slice(2),
}
const pinning = new Pinning(cores.masks)
const start = starter(pinning)
await pinning.begin()

if (options.check) {
  // On a small database with known rows. If an answer is wrong, no time matters.
  const checked = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../../../contract/frameworks/contract/main.js', import.meta.url))],
    { stdio: 'inherit', env: { ...process.env, ...(!options.database && { BENCH_NO_DATABASE: '1' }) } },
  )
  if (checked.status !== 0) {
    pinning.end()
    process.exit(checked.status ?? 1)
  }
  console.log('')
}

const postgres = options.database ? await findPostgres() : undefined
if (!postgres) console.log('Without the database, so its requests are left out')
let unlock: (() => Promise<void>) | undefined
let failures = 0

try {
  let database: string | undefined
  if (postgres) {
    unlock = await lockServer(postgres.url)
    database = await seedOrders({ server: postgres.url, orders: settings.size, migrations, log: console.log })
    const client = new pg.Client(database)
    await client.connect()
    const found = {
      storage: process.env.POSTGRES_URL ? 'as POSTGRES_URL has it' : 'memory',
      postgres: (await client.query('show server_version')).rows[0].server_version as string,
      data: await dataOf(database),
    }
    const most = Number((await client.query('show max_connections')).rows[0].max_connections)
    await client.end()
    // Each server has a pool of ten.
    if (most < variants.length * 10 + 20) {
      throw new Error(
        `PostgreSQL takes ${most} connections, and this needs ${variants.length * 10 + 20}: max_connections`,
      )
    }
    for (const key of ['storage', 'postgres', 'data'] as const) {
      if (run[key] !== undefined && run[key] !== found[key]) {
        throw new Error(
          `"${name}" was measured with another database (${key}: ${run[key]}, and now ${found[key]}). Take another --name.`,
        )
      }
    }
    Object.assign(run, found)
  }
  store.write(KEPT, run)
  const requests = await requestsFor(database, settings.size, settings.samples)
  const known = [...new Set(requests.map((request) => request.name)), 'process', 'events']
  const unknown = onlyRequests?.filter((request) => !known.includes(request)) ?? []
  if (unknown.length > 0)
    throw new Error(`There is no request ${unknown.join(', ')}. There are: ${known.join(', ')}`)

  if (options.profile) await profiles(requests, database)
  else await measure(requests, database)
} finally {
  pinning.end()
  agent.destroy()
  await unlock?.()
  postgres?.remove()
}
if (run.sessions.includes(session)) {
  session.end = new Date().toISOString()
  store.write(KEPT, run)
}
await joinParts()
process.exitCode = failures > 0 ? 1 : 0

interface Task {
  key: Key
  request: Request
  kind: Kind
}

/** The whole list for some variants, or what the options choose of it. */
function tasksOf<T extends Measured & { groups: Group[] }>(
  requests: T[],
  of: {
    variants: string[]
    groups: Group[]
    request?: (name: string) => boolean
    kind?: (name: string) => boolean
  },
) {
  const { request: wanted = () => true, kind: wantedKind = () => true } = of
  const tasks = of.groups.flatMap((group) =>
    of.variants
      .filter((variant) => (descriptions[variant]!.groups ?? ['bare', 'equal']).includes(group))
      .flatMap((variant) =>
        requests
          .filter((request) => request.groups.includes(group) && wanted(request.name))
          .flatMap((request) =>
            kindsOf(group, request, descriptions[variant]!)
              .filter(wantedKind)
              .map((kind) => ({
                key: { group, request: request.name, variant, kind } as Key,
                request,
                kind,
              })),
          ),
      ),
  )
  const main = of.variants.filter((variant) => allMain.includes(variant))
  const lives: Key[] = of.groups.flatMap((group) =>
    main.map((variant) => ({ group, request: 'process', variant, kind: 'process' })),
  )
  const events: Key[] = of.groups.includes('equal')
    ? main.map((variant) => ({ group: 'equal', request: 'events', variant, kind: 'events' }))
    : []
  return {
    tasks,
    others: [...lives, ...events].filter(({ request, kind }) => wanted(request) && wantedKind(kind)),
  }
}

/** Waits until the computer has nothing else to do. The servers are there and idle. */
async function quiet(time?: number): Promise<number> {
  const end = Date.now() + 15 * 60_000
  let busy = await busyNow(time)
  if (options.force) return busy
  for (let told = false; busy > BUSY; told = true) {
    if (!told) console.log(`\nWaiting: other work takes ${busy.toFixed(0)}% of this computer`)
    if (Date.now() > end) {
      throw new Error(
        'The computer was busy for 15 minutes. Start again when it is not: the run goes on where it was.',
      )
    }
    await wait(10_000)
    busy = await busyNow()
  }
  return busy
}

/** What every process does before it is measured, so that none is colder than another. */
async function warm(server: MeasuredServer, group: Group, requests: Request[], database: string | undefined) {
  // Not all have a way for the uploads, and they would take most of the time.
  const mix = requests.filter((request) => request.groups.includes(group) && request.topic !== 'files')
  await load(
    server,
    mix.flatMap((request) => request.load),
    { connections: 64, duration: settings.mix, seed: 5 },
  )
  if (group === 'equal' && database) await reset(database, settings.size)
}

async function measure(requests: Request[], database: string | undefined): Promise<void> {
  const { tasks, others } = tasksOf(requests, {
    variants,
    groups,
    request: wantsRequest,
    kind: wantsKind,
  })
  if (options.redo) for (const key of [...tasks.map((task) => task.key), ...others]) store.clear(key)

  const missing = (key: Key, round: number) => !store.has(key, round)
  const rounds = Array.from({ length: settings.rounds }, (_, round) => round)
  const time = (kind: Kind) => (kind === 'latency' ? settings.latencyDuration : settings.duration)
  // Beside the measurement itself: starting what sends, the comparison of the answers, and the reset.
  const known = store.read<Record<string, unknown>>('rates.json') ?? {}
  const unrated = LATENCY.filter((name) =>
    tasks.some(({ key, kind }) => kind === 'latency' && key.request === name && !known[name]),
  )
  const calibrating = unrated.length * allMain.length * (settings.warmup + settings.duration + 1)
  const seconds = rounds.reduce((sum, round) => {
    const todo = tasks.filter(({ key }) => missing(key, round))
    const blocks = new Set(todo.map(({ key }) => `${key.group} ${key.request} ${key.variant}`)).size
    const processes = new Set(todo.map(({ key }) => `${key.group} ${key.variant}`)).size
    const checks = new Set(todo.map(({ key }) => `${key.group} ${key.request}`)).size
    const writes = todo.filter(({ request }) => request.writes).length
    return (
      sum +
      todo.reduce((all, { kind }) => all + time(kind) + (kind === 'latency' ? 1.35 : 0.35), 0) +
      blocks * (settings.warmup + 0.4) +
      processes * (settings.mix + 1) +
      checks +
      writes * 0.6 +
      others.filter((key) => missing(key, round)).length * (settings.duration + 2.5)
    )
  }, calibrating)
  console.log(
    `\nAbout ${Math.ceil(seconds / 60)} minutes, until ${new Date(Date.now() + seconds * 1000).toLocaleTimeString()}. ` +
      'Stop it with Ctrl+C and start it again with the same options: it goes on where it was.\n',
  )

  const rates = await calibrate(requests, tasks, database)
  const answers = store.read<Answers>('answers.json') ?? {}

  for (const round of rounds) {
    for (const group of groups) {
      const todo = tasks.filter(({ key }) => key.group === group && missing(key, round))
      if (todo.length === 0) continue
      const taking = variants.filter((variant) => todo.some(({ key }) => key.variant === variant))
      const servers = new Map<string, StartedServer>()
      /** The process of a variant for this round. A new one when it has died. */
      const serverOf = async (variant: string) => {
        const there = servers.get(variant)
        if (there && !there.server.ended) return there.server
        const started = await start(variant, group, database)
        servers.set(variant, started)
        await warm(started.server, group, requests, database)
        return started.server
      }
      try {
        // A new process for each round: how V8 compiles the code differs from one to the next.
        for (const variant of turned(taking, round, round % 2 === 1)) await serverOf(variant)
        const names = [...new Set(todo.map(({ key }) => key.request))]
        for (const [index, requestName] of (round % 2 ? names.reverse() : names).entries()) {
          const busy = await quiet(1000)
          // Every variant right after the others, and in each round and for each request another one first.
          for (const variant of turned(taking, round + index, round % 2 === 1)) {
            const block = todo.filter(({ key }) => key.variant === variant && key.request === requestName)
            if (block.length === 0) continue
            await measureBlock(() => serverOf(variant), block, { round, busy, rates, answers, database })
          }
          process.stdout.write(
            `\rround ${round + 1} of ${settings.rounds}, ${group}: ${index + 1} of ${names.length} requests   `,
          )
        }
      } finally {
        await Promise.allSettled([...servers.values()].map(({ server }) => server.stop()))
        store.write('answers.json', answers)
      }
      if (database && (await dataOf(database)) !== run.data) {
        for (const { key, request } of todo) if (request.database) store.remove(key, round)
        throw new Error('The data is not what it was before the round, so this round with it is deleted.')
      }
    }
    for (const key of turned(
      others.filter((key) => missing(key, round)),
      round,
      round % 2 === 1,
    )) {
      const busy = await quiet(1000)
      const json = requests.find((request) => request.name === 'json')!.load[0]!
      const measurement = await counted(key, round, () =>
        key.kind === 'events'
          ? eventsOf(start, key.variant, settings.clients, settings.events)
          : lifeOf(start, key.variant, key.group as Group, json, settings.duration),
      )
      if (measurement) save(key, round, busy, measurement)
    }
  }
  process.stdout.write('\n')
}

/** Another one first each time, and every second time the other way round. */
function turned<T>(items: T[], by: number, reversed: boolean): T[] {
  const at = items.length ? by % items.length : 0
  const all = [...items.slice(at), ...items.slice(0, at)]
  return reversed ? all.reverse() : all
}

interface Circumstances {
  round: number
  busy: number
  rates: Record<string, number>
  answers: Answers
  database: string | undefined
}

/** The measurements of one request on one variant. They count together, when the answers were right before and after. */
async function measureBlock(
  serverOf: () => Promise<MeasuredServer>,
  tasks: Task[],
  { round, busy, rates, answers, database }: Circumstances,
): Promise<void> {
  const { request, key: first } = tasks[0]!
  const description = descriptions[first.variant]!
  const work = async () => {
    const server = await serverOf()
    const same = async () => {
      await verify(server.url, request, description, answers)
      if (request.writes) await reset(database!, settings.size)
    }
    await same()
    const connections = connectionsOf(tasks[0]!.kind)
    await load(server, request.load, { connections, duration: settings.warmup, seed: 99 })
    if (request.writes) await reset(database!, settings.size)
    const done: Array<{ key: Key; measurement: Measurement }> = []
    for (const { key, kind } of tasks) {
      const rate = kind === 'latency' ? rates[request.name]! : undefined
      const again = async () => {
        const result = await load(server, request.load, {
          connections: connectionsOf(kind),
          duration: rate === undefined ? settings.duration : latencyTime(settings, rate),
          ...(rate !== undefined && { rate }),
          seed: round,
          ...(request.statements !== undefined && { statements: request.statements }),
        })
        if (request.writes) await reset(database!, settings.size)
        return result
      }
      // A server that has died is started again by the next try of the whole block.
      const measurement = await counted(key, round, again, () => server.ended)
      if (measurement) done.push({ key, measurement })
    }
    await same()
    return done
  }

  for (let tries = 1; tries <= TRIES; tries++) {
    try {
      for (const { key, measurement } of await work()) save(key, round, busy, measurement)
      return
    } catch (error) {
      for (const { key } of tasks) store.discard(key, round, [String(error)])
      if (request.writes) await reset(database!, settings.size)
      if (tries < TRIES) continue
      failures++
      console.error(`\n${first.group} ${request.name} ${first.variant}, round ${round + 1}: ${error}`)
    }
  }
}

/** A measurement that did not go well is made again, and what was wrong with it is kept. */
async function counted(
  key: Key,
  round: number,
  work: () => Promise<Measurement>,
  /** Then another try is of no use, and the caller has to do something first. */
  gone: () => boolean = () => false,
): Promise<Measurement | undefined> {
  for (let tries = 1; tries <= TRIES; tries++) {
    let problems: string[]
    try {
      const result = await work()
      if (result.problems.length === 0) return result
      if (gone()) throw new Error(`The server is gone: ${result.problems.join('; ')}`)
      problems = result.problems
    } catch (error) {
      if (gone()) throw error
      problems = [String(error)]
    }
    store.discard(key, round, problems)
    if (tries === TRIES) {
      failures++
      console.error(`\n${Object.values(key).join(' ')}, round ${round + 1}: ${problems.join('; ')}`)
    }
  }
  return undefined
}
function save(key: Key, round: number, busy: number, { values }: Measurement): void {
  if (!run.sessions.includes(session)) {
    run.sessions.push(session)
    store.write(KEPT, run)
  }
  store.add(key, { round, date: new Date().toISOString(), busy, values })
}

/**
 * The rate at which latencies are compared: half of what the slowest variant of the main table takes, also of
 * those that this run does not measure. It is found once and
 * kept, so that every round and a variant that is added later have the same.
 */
async function calibrate(
  requests: Request[],
  tasks: Task[],
  database: string | undefined,
): Promise<Record<string, number>> {
  const kept = store.read<Record<string, { rate: number; found: Record<string, number> }>>('rates.json') ?? {}
  const wanted = LATENCY.filter((name) =>
    tasks.some(({ key, kind }) => kind === 'latency' && key.request === name && !kept[name]),
  )
  if (wanted.length > 0) {
    for (const name of wanted) kept[name] = { rate: Number.POSITIVE_INFINITY, found: {} }
    for (const variant of allMain) {
      const { server } = await start(variant, 'equal', database)
      try {
        await warm(server, 'equal', requests, database)
        await quiet(1000)
        for (const name of wanted) {
          const { load: sent, writes } = requests.find(
            (request) => request.name === name && request.groups.includes('equal'),
          )!
          const once = (duration: number) => load(server, sent, { connections: 64, duration, seed: 7 })
          await once(settings.warmup)
          for (let tries = 1; kept[name]!.found[variant] === undefined; tries++) {
            const { values, problems } = await once(settings.duration)
            if (writes) await reset(database!, settings.size)
            if (problems.length === 0) kept[name]!.found[variant] = values.rps!
            else if (tries === TRIES) throw new Error(`${variant} ${name}: ${problems.join('; ')}`)
          }
        }
      } finally {
        await server.stop()
      }
    }
    for (const name of wanted) {
      const half = Math.min(...Object.values(kept[name]!.found)) / 2
      const digits = 10 ** Math.max(0, Math.floor(Math.log10(half)) - 1)
      kept[name]!.rate = Math.max(1, Math.floor(half / digits) * digits)
    }
    store.write('rates.json', kept)
  }
  return Object.fromEntries(Object.entries(kept).map(([name, { rate }]) => [name, rate]))
}

/** Apart from the rounds, since a profiler costs time. */
async function profiles(requests: Request[], database: string | undefined): Promise<void> {
  const folder = join(store.folder, 'profiles')
  mkdirSync(folder, { recursive: true })
  for (const group of groups) {
    for (const variant of variants) {
      const description = descriptions[variant]!
      if (!(description.groups ?? ['bare', 'equal']).includes(group)) continue
      const wanted = requests.filter(
        (request) =>
          request.groups.includes(group) &&
          wantsRequest(request.name) &&
          kindsOf(group, request, description).length > 0,
      )
      const { server } = await start(variant, group, database)
      try {
        await warm(server, group, requests, database)
        for (const request of wanted) {
          const key = { group, request: request.name, variant, kind: 'profile' }
          const file = join(folder, `${group}--${request.name}--${variant}.cpuprofile`)
          if (!options.redo && store.has(key, 0) && existsSync(file)) continue
          const connections = connectionsOf(request.topic === 'files' ? 'upload' : 'profile')
          await load(server, request.load, { connections, duration: settings.warmup, seed: 99 })
          await server.startProfile()
          const measurement = await load(server, request.load, {
            connections,
            duration: settings.duration,
            seed: 1,
          })
          const profile = (await server.stopProfile()) as CpuProfile
          if (request.writes) await reset(database!, settings.size)
          writeFileSync(file, JSON.stringify(profile))
          store.add(
            key,
            { round: 0, date: new Date().toISOString(), values: measurement.values },
            sharesOf(profile, [
              { name: 'hinojs', path: /\/\.tmp\/hinojs\// },
              { name: 'the application', path: /\/frameworks\/(shared|variants)\// },
            ]),
          )
          process.stdout.write(`\r${group} ${variant}: ${request.name}                    `)
        }
      } finally {
        await server.stop()
      }
    }
  }
  process.stdout.write('\n')
}

/** All parts in one file, with what a reader needs to judge them. */
async function joinParts(): Promise<void> {
  const parts = store.all().filter(({ rounds, discarded }) => rounds.length > 0 || discarded.length > 0)
  const measured = [...new Set(parts.map(({ variant }) => variant))]
  const whole = tasksOf(await wholeList(), { variants: allVariants, groups: ['bare', 'equal'] })
  const missing = gapsOf([...whole.tasks.map(({ key }) => key), ...whole.others], parts, ROUNDS)
  const rates =
    store.read<Record<string, { rate: number; found: Record<string, number> }>>('rates.json') ?? {}
  // The shares of a profile do not depend on it, the times do.
  const rounds = parts.filter(({ kind }) => kind !== 'profile').flatMap((part) => part.rounds)
  const busy = Math.max(0, ...rounds.map((round) => round.busy ?? 0))
  const doubts = [
    run.settings.duration < 2 && `a measurement was ${run.settings.duration} seconds long`,
    missing.length > 0 &&
      `${missing.length} parts of the whole list are missing or have fewer than ${ROUNDS} rounds, such as ${missing.slice(0, 3).join(', ')}`,
    busy > BUSY && `the computer was ${busy.toFixed(0)}% busy with other work`,
    run.machine.hybrid && !run.machine.masks && 'the servers were not kept on the fast cores',
    run.code.changed && 'the code was not committed',
    ...unaskedOf(rates, allMain),
  ].filter((doubt): doubt is string => doubt !== false && doubt !== undefined)
  const file = join(root, 'bench/results/frameworks', `${name}.json`)
  const result = {
    name,
    /** Why this is no result to publish. Empty for a good one. */
    doubts,
    /** The parts that make it so. */
    missing,
    date: run.sessions[0]?.date ?? session.date,
    end: session.end,
    ...run,
    database: run.data
      ? { orders: run.settings.size, storage: run.storage, version: run.postgres }
      : undefined,
    rates,
    variants: Object.fromEntries(
      measured.map((variant) => {
        const description = describe(variant)
        return [
          variant,
          { ...description, versions: versionsOf(description.packages), size: sizeOf(description.packages) },
        ]
      }),
    ),
    parts,
  }
  rmSync(file, { force: true })
  writeFileSync(file, `${JSON.stringify(result)}\n`)
  const discarded = parts.reduce((sum, part) => sum + part.discarded.length, 0)
  console.log(`${parts.length} parts in ${file}`)
  if (discarded > 0)
    console.log(`${discarded} measurements did not count and were made again: see "discarded"`)
  if (doubts.length > 0) console.log(`NOT A RESULT TO PUBLISH: ${doubts.join(', ')}.`)
}

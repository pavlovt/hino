// The contract tests: every variant that is there, both groups, each in a process of its own.
import { type MeasuredServer, startServer } from '../../load/server.js'
import { orderRequests } from '../../orders/requests.js'
import { lockServer, reset, seedOrders } from '../../orders/seed.js'
import type { Group } from '../shared/run.js'
import { checkAnswer } from './check.js'
import { agent, send } from './client.js'
import { checkWritten, databaseRequests, ORDERS } from './database.js'
import { checkFeed } from './feed.js'
import { findPostgres } from './postgres.js'
import { type ContractRequest, plainRequests } from './requests.js'
import { SECRET } from './tokens.js'
import { describe, entry, migrations } from './variants.js'

const CLIENTS = 1000
const variants = process.env.BENCH_VARIANTS!.split(',')

let failed = 0
let passed = 0
async function test(name: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
    passed++
  } catch (error) {
    failed++
    console.error(`  FAILED ${name}: ${error instanceof Error ? error.message : error}`)
  }
}

async function ask(
  url: string,
  { request, answer, tooLarge: headersFirst = false, checkOnly: mayClose = false }: ContractRequest,
  ownMessages = false,
) {
  checkAnswer(await send(url, request, { headersFirst }), answer, {
    ownMessages,
    mayClose,
  })
}

/** One after another, so that the statements of each can be counted. */
async function checkEach(
  server: MeasuredServer,
  requests: ContractRequest[],
  ownMessages?: boolean,
): Promise<void> {
  for (const contract of requests) {
    const { answer } = contract
    await test(contract.name, async () => {
      await server.begin()
      await ask(server.url, contract, ownMessages)
      if (answer.statements !== undefined) {
        const { statements } = (await server.read()).counters
        if (statements !== answer.statements) {
          throw new Error(`${statements} SQL statements and not ${answer.statements}`)
        }
      }
    })
  }
}

/** The load script sends the requests of bench/orders too, so every kind of them has to be answered. */
async function checkMixed(url: string, database: string): Promise<void> {
  const kinds = await orderRequests({
    database,
    orders: ORDERS,
    secret: SECRET,
    samples: 20,
    nextCursor: async (page) => JSON.parse((await send(url, page)).body.toString()).nextCursor,
  })
  for (const { name, status = 200, variants: requests } of kinds) {
    for (const request of requests) {
      const answer = await send(url, request)
      if (answer.status !== status) throw new Error(`${name}: ${answer.status} for ${request.path}`)
    }
  }
}

async function checkVariant(variant: string, group: Group, all: ContractRequest[], database?: string) {
  const { ownSchemas = false, without = [] } = describe(variant)
  const requests = all.filter(
    ({ name, zodOnly }) => !(ownSchemas && zodOnly) && !without.some((left) => name.startsWith(left)),
  )
  let written = ''
  const env = { BENCH_GROUP: group, JWT_SECRET: SECRET, DATABASE_URL: database ?? '' }
  const server = await startServer(entry(variant), {
    env,
    output: (text) => {
      written += text
    },
  })
  try {
    // What writes is last: a new order would be in the pages of the others.
    const reads = requests.filter(({ writes }) => !writes)
    await checkEach(server, reads, ownSchemas)
    // Together, so that something kept from one request to another shows.
    const again = reads.filter(({ topic, tooLarge }) => topic !== 'files' && !tooLarge)
    await test('all at the same time', () =>
      Promise.all(
        Array.from({ length: 5 }, () => again)
          .flat()
          .map((contract) =>
            ask(server.url, contract, ownSchemas).catch((error) => {
              throw new Error(`${contract.name}: ${error.message}`)
            }),
          ),
      ))
    await checkEach(
      server,
      requests.filter(({ writes }) => writes),
      ownSchemas,
    )
    if (database && group === 'equal') {
      await test('what was written', () => checkWritten(database))
      await test('the mixed load', () => checkMixed(server.url, database))
    }
    if (group === 'equal') await test(`events to ${CLIENTS} clients`, () => checkFeed(server, CLIENTS))
  } finally {
    await test('the server stops', () => server.stop())
    // Writing a line for a request would be measured, and an answer does not show it.
    await test('nothing is written to the console', async () => {
      if (written) throw new Error(written.slice(0, 600))
    })
  }
}

const postgres = process.env.BENCH_NO_DATABASE ? undefined : await findPostgres()
if (!postgres) console.log('Without the database: no POSTGRES_URL and no Docker, or --no-database')
let unlock: (() => Promise<void>) | undefined
try {
  let database: string | undefined
  if (postgres) {
    unlock = await lockServer(postgres.url)
    database = await seedOrders({ server: postgres.url, orders: ORDERS, migrations })
  }
  const all = [...(await plainRequests()), ...(database ? await databaseRequests() : [])]
  for (const variant of variants) {
    for (const group of describe(variant).groups ?? (['bare', 'equal'] as const)) {
      const requests = all.filter(({ groups }) => groups.includes(group))
      const started = performance.now()
      const before = { passed, failed }
      if (database && group === 'equal') await reset(database, ORDERS)
      await test('the start', () => checkVariant(variant, group, requests, database))
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      console.log(
        `${variant} ${group}: ${passed - before.passed} passed, ${failed - before.failed} failed, ${seconds} s`,
      )
    }
  }
} finally {
  agent.destroy()
  await unlock?.()
  postgres?.remove()
}
process.exitCode = failed > 0 ? 1 : 0

// The requests as they are sent, and the check that every variant gives the same answers to them.
import assert from 'node:assert/strict'
import pg from 'pg'
import type { LoadRequest, LoadVariant } from '../../load/index.js'
import { orderRequests } from '../../orders/requests.js'
import { checkAnswer } from '../contract/check.js'
import { send } from '../contract/client.js'
import { databaseRequests } from '../contract/database.js'
import { type ContractRequest, plainRequests } from '../contract/requests.js'
import { SECRET } from '../contract/tokens.js'
import type { Description } from '../contract/variants.js'
import type { Group } from '../shared/run.js'
import { OrderPage } from '../shared/schemas.js'
import { Shop } from '../shared/shop.js'
import type { Measured } from './plan.js'
import { digest } from './store.js'

export interface Request extends Measured {
  groups: Group[]
  database: boolean
  writes: boolean
  /** SQL statements, as the contract has them. */
  statements?: number
  load: LoadRequest[]
  /** Only without a database: the exact answers for the data of a run are not in the contract. */
  contract?: ContractRequest
}

export async function requestsFor(
  database: string | undefined,
  orders: number,
  samples: number,
): Promise<Request[]> {
  const plain = (await plainRequests())
    .filter(({ checkOnly }) => !checkOnly)
    .map(
      (contract): Request => ({
        name: contract.name,
        topic: contract.topic,
        groups: contract.groups,
        database: false,
        writes: false,
        load: [{ name: contract.name, status: contract.answer.status, variants: [contract.request] }],
        contract,
      }),
    )
  if (!database) return plain

  // The cursors come from the SQL that all variants share, and not from one of them.
  const shop = new Shop(database)
  try {
    const nextCursor = async ({ path, headers }: LoadVariant) => {
      const payload = headers!.authorization!.split('.')[1]!
      const { sub } = JSON.parse(Buffer.from(payload, 'base64url').toString())
      const query = Object.fromEntries(new URL(path, 'http://localhost').searchParams)
      return (await shop.orders(Number(sub), OrderPage.parse(query))).nextCursor
    }
    const mixed = await orderRequests({ database, orders, secret: SECRET, samples, nextCursor })
    const of = (name: string) => mixed.find((request) => request.name === name)!.variants
    const page: LoadVariant[] = []
    for (const { path, headers = {} } of of('list-filtered')) {
      const cursor = await nextCursor({ path: path.replace('limit=20', 'limit=1'), headers })
      page.push({ path: cursor ? `${path}&cursor=${cursor}` : path, headers })
    }
    const callers = of('list').map(({ headers = {} }) => headers)
    const variants: Record<string, LoadVariant[]> = {
      row: of('product'),
      page,
      order: of('show'),
      'five-queries': callers.map((headers) => ({ path: '/overview', headers })),
      insert: callers.map((headers, index) => ({
        method: 'POST',
        path: '/baskets',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ total: 100 + index }),
      })),
      transaction: of('place'),
    }
    const contract = (await databaseRequests()).filter(({ checkOnly }) => !checkOnly)
    const single = contract.map(({ name, topic, groups, writes = false, answer }): Request => {
      if (!variants[name]) throw new Error(`There is no load for ${name}`)
      return {
        name,
        topic,
        groups,
        database: true,
        writes,
        ...(answer.statements !== undefined && { statements: answer.statements }),
        load: [{ name, status: answer.status, variants: variants[name] }],
      }
    })
    return [
      ...plain,
      ...single,
      { name: 'mixed', topic: 'mixed', groups: ['equal'], database: true, writes: true, load: mixed },
    ]
  } finally {
    await shop.close()
  }
}

/** All that can be measured, also without a database: only names and topics. */
export async function wholeList(): Promise<Array<Measured & { groups: Group[] }>> {
  const contract = [...(await plainRequests()), ...(await databaseRequests())]
  return [
    ...contract.filter(({ checkOnly }) => !checkOnly),
    { name: 'mixed', topic: 'mixed', groups: ['equal'] },
  ]
}

/** Of the many rows that a request asks for, how many are compared before and after each measurement. */
const COMPARED = 10

/** The answers of the first variant, by request. The others have to give the same. */
export type Answers = Record<string, string>

/**
 * Without a database the exact answer is in the contract. With one, all variants have to answer the same as the
 * first one did, now and in every round: also a row that somebody changed and nobody changed back shows.
 */
export async function verify(
  url: string,
  { name, load, contract }: Request,
  { ownSchemas = false }: Description,
  answers: Answers,
): Promise<void> {
  if (contract) {
    checkAnswer(await send(url, contract.request), contract.answer, { ownMessages: ownSchemas })
    return
  }
  for (const { name: kind, status = 200, variants } of load) {
    const bodies: string[] = []
    // From the whole list, and not its beginning.
    const step = Math.max(1, Math.floor(variants.length / COMPARED))
    for (let at = 0; at < variants.length && bodies.length < COMPARED; at += step) {
      const answer = await send(url, variants[at]!)
      assert.equal(answer.status, status, `${name}, ${variants[at]!.path}: status ${answer.status}`)
      const body = answer.body.toString()
      if (status !== 201) bodies.push(body)
      else {
        const { id, createdAt, ...rest } = JSON.parse(body)
        assert.ok(id > 0 && createdAt, `${name}: no id or no time`)
        bodies.push(JSON.stringify(rest))
      }
    }
    const found = digest(bodies.join('\n'))
    const key = `${name} ${kind}`
    answers[key] ??= found
    assert.equal(found, answers[key], `${key}: another answer than the first variant gave`)
  }
}

/** All rows of the tables. After a round and its `reset()` they are the same as before it, or it does not count. */
export async function dataOf(database: string): Promise<string> {
  const client = new pg.Client(database)
  await client.connect()
  try {
    const sums: string[] = []
    for (const [table, key] of [
      ['customers', 'id'],
      ['products', 'id'],
      ['orders', 'id'],
      ['order_lines', 'order_id, product_id'],
      ['outbox_messages', 'id'],
    ]) {
      const { rows } = await client.query(
        `select count(*) as count, coalesce(sum(hashtextextended(t::text, 0)::numeric), 0) as sum from (select * from ${table} order by ${key}) t`,
      )
      sums.push(`${table} ${rows[0].count} ${rows[0].sum}`)
    }
    return sums.join(', ')
  } finally {
    await client.end()
  }
}

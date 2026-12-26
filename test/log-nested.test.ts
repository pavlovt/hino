// What a driver's error carries stays out of the log wherever the error is, and looking for it
// does no more than writing the line does.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { forLog } from '../src/error-for-log.js'
import { ConsoleLogger } from '../src/logger.js'

const SECRET = 'ada@example.com'
const postgres = () =>
  Object.assign(new Error('duplicate key'), {
    severity: 'ERROR',
    code: '23505',
    detail: `Key (email)=(${SECRET}) already exists.`,
    query: 'insert into users values ($1)',
    params: [SECRET],
  })
const mysql = (extra: object = {}) =>
  Object.assign(new Error('The insert failed'), {
    code: 'ER_DUP_ENTRY',
    sqlMessage: `Duplicate entry '${SECRET}' for key 'users.email'`,
    ...extra,
  })
const redis = () => Object.assign(new Error('READONLY'), { command: { name: 'set', args: ['k', SECRET] } })

class Box {
  constructor(readonly inner: unknown) {}
  toJSON() {
    return { inner: this.inner }
  }
}

class Wrapped extends Error {
  #inner: unknown
  #name: 'cause' | 'errors'
  constructor(name: 'cause' | 'errors', inner: unknown) {
    super('Wrapped')
    this.#inner = inner
    this.#name = name
  }
  override get cause() {
    return this.#name === 'cause' ? this.#inner : undefined
  }
  get errors() {
    return this.#name === 'errors' ? this.#inner : undefined
  }
}

/** As any other logger may write it: with what `cause` and `errors` give, and each field. */
function everything(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== 'object' || value === null || seen.has(value)) return String(value)
  seen.add(value)
  const { message, stack, cause, errors } = value as Record<string, unknown>
  const items = value instanceof Map || value instanceof Set ? [...value] : []
  return [message, stack, cause, errors, ...Object.values(value), ...items]
    .map((one) => everything(one, seen))
    .join('\n')
}

const lines: string[] = []
const written = (error: unknown): string => {
  vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line))
  new ConsoleLogger().error('Failed', { error })
  return lines.at(-1)!
}
afterEach(() => vi.restoreAllMocks())

const places: Array<[string, (inner: Error) => Error]> = [
  ['a field of a plain object', (inner) => Object.assign(new Error('x'), { meta: { deep: { inner } } })],
  ['a list in a list', (inner) => Object.assign(new Error('x'), { rows: [[inner]] })],
  ['a cause that is a list in a list', (inner) => new Error('x', { cause: [[inner]] })],
  ['a cause that is an object', (inner) => new Error('x', { cause: { inner } })],
  ['errors in lists', (inner) => Object.assign(new Error('x'), { errors: [[inner]] })],
  ['an AggregateError in a cause', (inner) => new Error('x', { cause: new AggregateError([{ inner }]) })],
  ['an object of a class', (inner) => new Error('x', { cause: new Box(new Box(inner)) })],
  ['a Map', (inner) => Object.assign(new Error('x'), { all: { inner, map: new Map([['k', inner]]) } })],
  ['a Set', (inner) => Object.assign(new Error('x'), { all: { inner, set: new Set([inner]) } })],
  ['a getter `cause` of the class', (inner) => new Wrapped('cause', inner)],
  ['a getter `errors` of the class', (inner) => new Wrapped('errors', [inner])],
]
const drivers: Array<[string, () => Error]> = [
  ['PostgreSQL', postgres],
  ['MySQL', mysql],
  ['Redis', redis],
]

describe('an error with data inside another', () => {
  test.each(
    places.flatMap(([place, put]) => drivers.map(([name, make]) => [place, name, put, make] as const)),
  )('%s, %s', (_place, _name, put, make) => {
    const error = put(make())
    expect(everything(error)).toContain(SECRET)
    expect(everything(forLog(error))).not.toContain(SECRET)
    const line = written(error)
    expect(line).not.toContain(SECRET)
    expect(line).toMatch(/duplicate key|The insert failed|READONLY/)
  })

  test('MySQL: a message of its own, and what the server said beside it, without a statement', () => {
    const clean = forLog(mysql()) as unknown as { message: string; sqlMessage: string }
    expect(clean.message).toBe('The insert failed')
    expect(clean.sqlMessage).toBe("Duplicate entry '…' for key 'users.email'")
  })

  test('something thrown that is no error', () => {
    expect(everything(forLog({ reason: postgres() }))).not.toContain(SECRET)
  })

  test('the same object comes back when there is nothing to take out', () => {
    const error = Object.assign(new Error('x', { cause: new Wrapped('errors', []) }), {
      meta: { list: [[1]] },
    })
    expect(forLog(error)).toBe(error)
  })
})

describe('an object of a class', () => {
  test('without data in it stays the same object, beside an error that has some', () => {
    const [at, url, box] = [new Date(0), new URL('https://a.example'), new Box(new Error('fine'))]
    const clean = forLog(Object.assign(postgres(), { at, url, box, bytes: Buffer.from('x') })) as unknown as {
      at: unknown
      url: unknown
      box: unknown
    }
    expect([clean.at, clean.url, clean.box]).toEqual([at, url, box])
    expect(clean.at).toBe(at)
    expect(clean.box).toBe(box)
  })

  test('that cannot be read does not take the line with it', () => {
    const { proxy, revoke } = Proxy.revocable({ a: 1 }, {})
    const error = Object.assign(new Error('x'), { field: new Box({ list: [new Box(1)] }) })
    expect(forLog(error)).toBe(error)
    const broken = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('no')
        },
      },
    )
    expect(forLog(Object.assign(error, { broken }))).toBe(error)
    revoke()
    expect(() => forLog(Object.assign(error, { proxy }))).not.toThrow()
  })
})

describe('looking for it', () => {
  test('calls no getter that a logger would not', () => {
    const called: string[] = []
    class Lazy extends Error {
      get query() {
        called.push('query')
        return 'select'
      }
      get anything() {
        called.push('anything')
        return 1
      }
    }
    const error = Object.assign(new Lazy('x'), { inner: postgres() })
    Object.defineProperty(error, 'hidden', { get: () => called.push('hidden'), enumerable: false })
    Object.defineProperty(error, 'broken', {
      get() {
        throw new Error('no')
      },
      enumerable: true,
    })
    expect(everything(forLog(error))).not.toContain(SECRET)
    expect(called).toEqual([])
  })

  test('goes round a circle once, through objects and lists too', () => {
    const error = Object.assign(postgres(), { meta: { list: [] as unknown[] } })
    error.meta.list.push(error, error.meta)
    const clean = forLog(error) as unknown as typeof error
    expect(clean.meta.list[0]).toBe(clean)
    expect(clean.meta.list[1]).toBe(clean.meta)
    expect(written(error)).not.toContain(SECRET)
  })

  test('ends in a large graph, and leaves out what it has not looked at', () => {
    const many = Array.from({ length: 200_000 }, (_, id) => ({ id }))
    const error = Object.assign(new Error('x'), { response: { many }, last: postgres() })
    let at = performance.now()
    const clean = forLog(error)
    // Far more than it takes: it is there for work that grows with the graph many times over.
    expect(performance.now() - at).toBeLessThan(1_000)
    expect(everything(clean)).not.toContain(SECRET)

    const nodes = Array.from({ length: 20_000 }, () => new Box(undefined) as { inner: unknown })
    for (const [n, node] of nodes.entries())
      node.inner = [nodes[n + 1], nodes[(n * 7) % nodes.length], postgres()]
    at = performance.now()
    expect(everything(forLog(Object.assign(new Error('x'), { nodes })))).not.toContain(SECRET)
    expect(performance.now() - at).toBeLessThan(1_000)

    let chain: Error = postgres()
    for (let n = 0; n < 5_000; n++)
      chain = Object.assign(new Error(`${n}`, { cause: chain }), { n: { chain } })
    at = performance.now()
    expect(written(chain)).not.toContain(SECRET)
    expect(performance.now() - at).toBeLessThan(1_000)
  })
})

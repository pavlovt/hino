import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { bare, forLog } from '../src/error-for-log.js'
import { ConsoleLogger, type ConsoleLoggerOptions, Controller, Get, type LogFields } from '../src/index.js'
import { createTestApp } from '../src/testing/index.js'

/** Everything that a logger can find in a value, whichever way it looks. */
function everything(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== 'object' || value === null) return String(value)
  if (seen.has(value)) return ''
  seen.add(value)
  return Reflect.ownKeys(value)
    .map((key) => `${String(key)}=${everything((value as Record<PropertyKey, unknown>)[key], seen)}`)
    .join('\n')
}

const failed = async (work: () => Promise<unknown>): Promise<Error> => {
  try {
    await work()
  } catch (error) {
    return error as Error
  }
  throw new Error('it did not fail')
}

describe('forLog', () => {
  test("a real error of Drizzle and PostgreSQL keeps what finds the query, and not the query's data", async () => {
    const client = new PGlite()
    try {
      const db = drizzle({ client })
      await db.execute(sql`create table users (email text constraint users_email_key unique)`)
      const insert = () => db.execute(sql`insert into users (email) values (${'hidden@example.com'})`)
      await insert()
      const error = await failed(insert)
      // What this is about: the data is there more than once.
      expect(everything(error).match(/hidden@example\.com/g)!.length).toBeGreaterThan(1)

      const clean = forLog(error) as unknown as Error & {
        query: string
        cause: Record<string, unknown> & Error
      }
      expect(everything(clean)).not.toContain('hidden')
      expect(clean).toBeInstanceOf(Error)
      expect(clean.name).toBe(error.name)
      expect(clean.message).toBe('Failed query: insert into users (email) values ($1)')
      expect(clean.query).toBe('insert into users (email) values ($1)')
      expect(clean.stack).toContain('error-for-log.test')
      expect(clean.cause).toMatchObject({ code: '23505', constraint: 'users_email_key', table: 'users' })
      expect(clean.cause.message).toContain('duplicate key value violates unique constraint')
      // The one that was thrown is as it was: the application may still look at it.
      expect(everything(error)).toContain('hidden')
    } finally {
      await client.close()
    }
  })

  test('errors of ioredis, postgres.js and mysql2', () => {
    const redis = Object.assign(new Error("ERR unknown command 'x', with args beginning with: 'hidden'"), {
      command: { name: 'evalsha', args: ['hidden'] },
    })
    expect(forLog(redis)).toMatchObject({ message: "ERR unknown command 'x'", command: 'evalsha' })
    const postgres = Object.assign(new Error('duplicate key'), {
      code: '23505',
      severity: 'ERROR',
      detail: 'Key (email)=(hidden) already exists.',
      where: 'COPY users, line 1: "hidden"',
      constraint_name: 'users_email_key',
    })
    for (const [name, value] of Object.entries({
      query: 'insert $1',
      parameters: ['hidden'],
      args: ['hidden'],
    })) {
      // As postgres.js has them: not enumerable, and pino or a debugger still finds them.
      Object.defineProperty(postgres, name, { value, enumerable: false })
    }
    const mysql = Object.assign(new Error('Unknown column'), {
      code: 'ER_BAD_FIELD_ERROR',
      sqlMessage: 'Unknown column',
      sql: "select * from users where email = 'hidden'",
    })
    for (const error of [redis, postgres, mysql]) expect(everything(forLog(error))).not.toContain('hidden')
    expect(forLog(postgres)).toMatchObject({ constraint_name: 'users_email_key', query: 'insert $1' })
    expect(forLog(mysql)).toMatchObject({ code: 'ER_BAD_FIELD_ERROR' })
  })

  test('the value that MySQL quotes in its message, and not the names', () => {
    const mysql = (sqlMessage: string) =>
      Object.assign(new Error(sqlMessage), {
        code: 'ER_X',
        errno: 1062,
        sqlState: '23000',
        sqlMessage,
        sql: 'hidden',
      })
    for (const [message, clean] of [
      [
        "Duplicate entry 'hidden@example.com' for key 'users.email'",
        "Duplicate entry '…' for key 'users.email'",
      ],
      [
        "Duplicate entry 'hid'den' for key 'x' for key 'users.email'",
        "Duplicate entry '…' for key 'users.email'",
      ],
      [
        "Incorrect integer value: 'hidden' for column 'age' at row 1",
        "Incorrect integer value: '…' for column 'age' at row 1",
      ],
      ["Truncated incorrect DOUBLE value: 'hidden'", "Truncated incorrect DOUBLE value: '…'"],
      [
        "You have an error in your SQL syntax; check the manual near 'hidden' at line 1",
        "You have an error in your SQL syntax; check the manual near '…' at line 1",
      ],
      [
        "Incorrect datetime value: 'hidden' for column 'at' at row 2",
        "Incorrect datetime value: '…' for column 'at' at row 2",
      ],
      ["Invalid utf8mb4 character string: 'hidden'", "Invalid utf8mb4 character string: '…'"],
      [
        "BIGINT UNSIGNED value is out of range in '(`shop`.`t`.`a` - hidden)'",
        "BIGINT UNSIGNED value is out of range in '…'",
      ],
      [
        `Invalid JSON text: "Invalid value." at position 1 in value for column 'hidden'.`,
        "Invalid JSON text: '…'.",
      ],
      [
        "Access denied for user 'hidden'@'10.0.0.1' (using password: YES)",
        "Access denied for user '…' (using password: YES)",
      ],
      ["A message of a later version: 'hidden', and 'more'", "A message of a later version: '…'"],
      ["Truncated incorrect DOUBLE value: 'x for column 'hidden'", "Truncated incorrect DOUBLE value: '…'"],
      ["Table 'shop.hidden' of 'hidden'", "Table '…'"],
      // Names, in forms that are known.
      ["Data too long for column 'name' at row 1", "Data too long for column 'name' at row 1"],
      ["Unknown column 'nmae' in 'field list'", "Unknown column 'nmae' in 'field list'"],
      ["Column 'name' cannot be null", "Column 'name' cannot be null"],
      ["Field 'name' doesn't have a default value", "Field 'name' doesn't have a default value"],
      ["Table 'shop.orders' doesn't exist", "Table 'shop.orders' doesn't exist"],
      ["Check constraint 'positive' is violated.", "Check constraint 'positive' is violated."],
      [
        'Cannot add or update a child row: a foreign key constraint fails (`shop`.`orders`)',
        'Cannot add or update a child row: a foreign key constraint fails (`shop`.`orders`)',
      ],
    ] as const) {
      const error = mysql(message)
      for (const one of [error, new Error('Not saved', { cause: error })]) {
        expect(everything(forLog(one)), message).not.toMatch(/hidden|hid'den/)
      }
      const cleaned = forLog(error) as unknown as Error
      expect(cleaned).toMatchObject({ message: clean, sqlMessage: clean, code: 'ER_X', errno: 1062 })
      expect(cleaned.stack).toContain('error-for-log.test')
      expect(everything(bare(error)), message).not.toMatch(/hidden|hid'den/)
    }
    const around = new Error(`Not saved: ${mysql("Duplicate entry 'hidden' for key 'k'").message}`)
    expect(everything(forLog(around))).not.toContain('hidden')
    const own = new Error("The incorrect value: 'x' for column 'y'")
    expect(forLog(own)).toBe(own)
  })

  test("an application's own error is the same object, whatever its fields are called", () => {
    class OrderError extends Error {
      params = { order: 5 }
      args = ['a']
      detail = 'the third line'
      sql = 'none'
      query = { page: 1 }
      command = { name: 'ship' }
    }
    const error = new OrderError('Not shipped, params: 5', { cause: new TypeError('x') })
    expect(forLog(error)).toBe(error)
    const several = new AggregateError([error], 'several')
    expect(forLog(several)).toBe(several)
    for (const other of ['text', 5, null, undefined]) expect(forLog(other)).toBe(other)
    const object = { any: 'thing' }
    expect(forLog(object)).toBe(object)
  })

  test("an application's error around a driver's keeps its name and fields", () => {
    const driver = Object.assign(new Error('Failed query: select $1\nparams: hidden'), {
      query: 'select $1',
      params: ['hidden'],
    })
    class OrderError extends Error {
      override name = 'OrderError'
      order = 5
      lines = ['a', 'b']
      #secret = 'mine'
      get short() {
        return `#${this.#secret}`
      }
      toJSON() {
        return { secret: this.#secret }
      }
      log = () => this.#secret
    }
    for (const error of [
      new OrderError('Not saved', { cause: driver }),
      Object.assign(new OrderError('Not saved'), { inner: driver }),
      Object.assign(new OrderError('Not saved'), { errors: [driver, 'text'] }),
      new OrderError(`Not saved: ${driver.message}`),
    ]) {
      const clean = forLog(error) as unknown as OrderError
      expect(everything(clean)).not.toContain('hidden')
      // A plain error with values only: nothing on it can ask for a private field that is not there.
      expect(Object.getPrototypeOf(clean)).toBe(Error.prototype)
      expect(clean).toMatchObject({ name: 'OrderError', order: 5, lines: ['a', 'b'] })
      expect(Object.values(clean).some((value) => typeof value === 'function')).toBe(false)
      expect(() => JSON.stringify(clean)).not.toThrow()
      expect(clean.message).toMatch(/^Not saved/)
      expect(clean.stack).toContain('error-for-log.test')
    }
  })

  test('a circle, a very deep chain and getters that throw are no trouble', () => {
    const driver = () => Object.assign(new Error('x'), { query: 'q', params: ['hidden'] })
    const loop = driver() as Error & { errors?: unknown[] }
    loop.cause = loop
    loop.errors = Array.from({ length: 20 }, () => loop)
    const clean = forLog(loop) as unknown as Error
    expect(clean.cause).toBe(clean)
    expect(everything(clean)).not.toContain('hidden')

    let deep: Error = driver()
    for (let i = 0; i < 20_000; i++) deep = new Error('around', { cause: deep })
    let inner = forLog(deep) as unknown
    for (let i = 0; inner instanceof Error; i++) {
      expect(i).toBeLessThan(60)
      inner = inner.cause
    }
    expect(inner).toBe('An error that is too deep inside others')

    const trap = driver()
    Object.defineProperty(trap, 'extra', {
      enumerable: true,
      get() {
        throw new Error('no')
      },
    })
    expect(everything(forLog(trap))).not.toContain('hidden')
  })
})

test("an application's own logger gets the error of a request without the data", async () => {
  const lines: LogFields[] = []
  const logger = {
    debug() {},
    info() {},
    warn() {},
    error: (_message: string, fields: LogFields = {}) => void lines.push(fields),
  }
  const own = Object.assign(new Error('mine'), { order: 5 })
  @Controller()
  class Routes {
    @Get('driver')
    driver() {
      throw Object.assign(new Error('Failed query: select $1\nparams: hidden'), {
        query: 'select $1',
        params: ['hidden'],
      })
    }
    @Get('own')
    own() {
      throw own
    }
  }
  const app = await createTestApp({ controllers: [Routes], logger })
  expect((await app.request('/driver')).status).toBe(500)
  expect((await app.request('/own')).status).toBe(500)
  expect(everything(lines[0])).not.toContain('hidden')
  expect(lines[0]!.error).toMatchObject({ message: 'Failed query: select $1' })
  expect(lines[1]!.error).toBe(own)
})

describe('ConsoleLogger', () => {
  afterEach(() => void vi.restoreAllMocks())
  const written = (fields: LogFields, options?: ConsoleLoggerOptions): Record<string, any> => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
    new ConsoleLogger(options).info('line', fields)
    return JSON.parse(lines[0]!)
  }

  const secrets = `password passwordHash newPassword PASSWD passphrase token accessToken refresh_token
    x-csrf-token tokens tokenHash jwt authorization Proxy-Authorization cookie Set-Cookie secret clientSecret
    JWT_SECRET secretAccessKey apiKey x-api-key X-API-Key APIKey apikey clientsecret accesstoken private_key
    accessKey credentials session sessionId sessionIds session_id sessionid sid connect.sid pwd passcode pin userPin otp
    totp recoveryCode recoveryCodes signingKey encryption_key masterKey hmacKey privateKey password1 token2
    apiKey2 pin_2`.split(/\s+/)
  test('the value of a field with a secret name is not written, at any depth', () => {
    for (const name of secrets) {
      const error = Object.assign(new Error('e', { cause: { [name]: 'hidden' } }), { [name]: 'hidden' })
      const line = written({
        [name]: 'hidden',
        list: [{ inside: { [name]: { any: 'hidden' } } }, [{ [name]: ['hidden'] }]],
        json: { toJSON: () => ({ [name]: 'hidden' }) },
        error,
      })
      expect(JSON.stringify(line), name).not.toContain('hidden')
      expect(line[name], name).toBe('[redacted]')
      expect(line.error.cause[name], name).toBe('[redacted]')
      // As `[...headers]` gives them, and one inside a list.
      expect(
        JSON.stringify(
          written({
            headers: [
              ['x-a', 'b'],
              [name, 'hidden'],
            ],
            one: [name, ['hidden']],
          }),
        ),
      ).not.toContain('hidden')
    }
    // The end of a name says what it is, however long the name.
    expect(written({ [`${'x'.repeat(500)}Password`]: 'hidden' })[`${'x'.repeat(500)}Password`]).toBe(
      '[redacted]',
    )
  })

  test("a driver's error that the application logs is without its data too", () => {
    const error = Object.assign(new Error('Failed query: select $1\nparams: hidden'), {
      query: 'select $1',
      params: ['hidden'],
    })
    const line = written({ error: new Error('around', { cause: error }), list: [error] })
    expect(JSON.stringify(line)).not.toContain('hidden')
    expect(line.error.cause).toMatchObject({ message: 'Failed query: select $1', query: 'select $1' })
  })

  test('a number, a boolean and a name that is only about a secret are written', () => {
    const fields = {
      password: null,
      token: true,
      tokens: 512,
      cookies: 0,
      tokenCount: 'many',
      tokenId: 'a',
      secret_ids: 'a',
      passwordChangedAt: 'yesterday',
      cookieName: 'session',
      tokenType: 'Bearer',
      secretary: 'eve',
      tokenizer: 'fast',
      key: 'k',
      author: 'ada',
      pass: 'gold',
      keyboard: 'x',
      monkey: 'm',
      auth: 'basic',
      sessionCount: 'few',
      shipping: 'fast',
      side: 'left',
      publicKey: 'k',
      primaryKey: 'id',
      pair: ['x', 'y'],
      list: ['password'],
    }
    expect(written(fields)).toMatchObject(fields)
  })

  test('a number under the name of a secret is one, unless the name counts', () => {
    const secrets = { password: 12345678, pin: 1234, otp: 123456, token: 5n, inside: { apiKey: 1 }, pins: 1 }
    expect(written(secrets)).toMatchObject({
      password: '[redacted]',
      pin: '[redacted]',
      otp: '[redacted]',
      token: '[redacted]',
      inside: { apiKey: '[redacted]' },
      pins: '[redacted]',
    })
    const counts = {
      inputTokens: 1,
      maxTokens: 2,
      tokens: 3,
      tokensUsed: 4,
      tokens_total: 5,
      sessions: 6,
      apiKeys: 7,
    }
    expect(written({ ...counts, cacheTokens: 5n })).toMatchObject({ ...counts, cacheTokens: '5' })
    // The same names with a text are secrets.
    expect(written({ tokens: 'a', tokensUsed: 'b' })).toMatchObject({
      tokens: '[redacted]',
      tokensUsed: '[redacted]',
    })
  })

  test('`redact` is a list of the application in place of that one, or none', () => {
    const fields = { password: 'p', email: 'e', inside: { email: 'e', EMAIL: 'E' }, emails: 3, email2: true }
    // With `g`, `test()` would find only every second one.
    expect(written(fields, { redact: /email/gi })).toMatchObject({
      password: 'p',
      email: '[redacted]',
      inside: { email: '[redacted]', EMAIL: '[redacted]' },
      emails: '[redacted]',
      email2: true,
    })
    expect(written(fields, { redact: false })).toMatchObject(fields)
    expect(written(fields, {})).toMatchObject({ password: '[redacted]', email: 'e' })
  })

  test('an error that cannot be read is a text', () => {
    const error = new Error('x')
    Object.defineProperty(error, 'message', {
      get() {
        throw new Error('no')
      },
    })
    expect(written({ error, list: [error] })).toMatchObject({
      error: 'An error that cannot be read',
      list: ['An error that cannot be read'],
    })
  })

  test('a long text is cut, and so are many', () => {
    const line = written({ text: 'a'.repeat(1_000_000), error: new Error('b'.repeat(1_000_000)) })
    expect(line.text).toBe(`${'a'.repeat(10_000)}… [990000 more characters]`)
    expect(JSON.stringify(line).length).toBeLessThan(40_000)
    const many = Object.fromEntries(
      Array.from({ length: 1000 }, (_, index) => [`k${index}`, 'x'.repeat(9_000)]),
    )
    expect(JSON.stringify(written({ many })).length).toBeLessThan(300_000)
    const names = Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [`${index}${'n'.repeat(50_000)}`, 1]),
    )
    expect(JSON.stringify(written({ names })).length).toBeLessThan(400_000)
  })

  test('the work for one line is bounded', () => {
    const wide = { list: Array.from({ length: 1_000_000 }, (_, index) => ({ index })) }
    expect(JSON.stringify(written({ wide })).length).toBeLessThan(200_000)
    expect(JSON.stringify(written({ wide }))).toContain('[Too much]')

    let deep: Record<string, unknown> = { password: 'hidden' }
    for (let i = 0; i < 100_000; i++) deep = { deep }
    expect(JSON.stringify(written({ deep }))).toContain('[Too deep]')

    // Every level twice: a tree of 2^60 nodes that is 60 objects.
    let twice: Record<string, unknown> = {}
    for (let i = 0; i < 60; i++) twice = { a: twice, b: twice }
    expect(JSON.stringify(written({ twice })).length).toBeLessThan(200_000)
    expect(written({ bytes: new Uint8Array(10_000_000) }).bytes).toBe('[10000000 bytes]')
  })

  test('the rest is as JSON.stringify writes it', () => {
    const shared = { a: 1 }
    const fields = {
      when: new Date(0),
      list: [undefined, () => 1, Number.NaN, 1n, shared, shared],
      nothing: undefined,
      boxed: new String('text'),
      map: new Map([['a', 1]]),
      own: JSON.parse('{"__proto__":{"x":1}}'),
    }
    const line = written(fields)
    expect(line).toMatchObject({
      when: '1970-01-01T00:00:00.000Z',
      list: [null, null, null, '1', { a: 1 }, { a: 1 }],
      boxed: 'text',
      map: {},
    })
    expect('nothing' in line).toBe(false)
    expect(JSON.stringify(line.own)).toBe('{"__proto__":{"x":1}}')
    // One that throws costs the fields, and not the line.
    const throws = {
      get x() {
        throw new Error('no')
      },
    }
    expect(written({ throws }).logError).toBe('The fields could not be written: no')
  })
})

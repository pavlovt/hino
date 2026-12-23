import type { StandardSchemaV1 } from '@standard-schema/spec'
import { afterEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { ConfigError, createApp, createConfig, Injectable, inject, parseConfig } from '../src/index.js'

/** A Standard Schema written by hand, for what a library's own schemas do not return. */
const schemaOf = <T>(
  validate: (value: unknown) => StandardSchemaV1.Result<T> | Promise<StandardSchemaV1.Result<T>>,
): StandardSchemaV1<unknown, T> => ({ '~standard': { version: 1, vendor: 'test', validate } })

afterEach(() => {
  vi.unstubAllEnvs()
})

test('the values come from process.env unless a source is given', () => {
  vi.stubEnv('HINO_TEST_REGION', 'eu')
  expect(parseConfig(z.object({ HINO_TEST_REGION: z.string() }))).toEqual({ HINO_TEST_REGION: 'eu' })
})

test('a source may be a function, read when the configuration is', async () => {
  let region = 'eu'
  const Env = createConfig(z.object({ REGION: z.string() }), { source: () => ({ REGION: region }) })
  @Injectable()
  class Service {
    env = inject(Env)
  }
  region = 'us'
  const app = await createApp({ providers: [Service], logger: false })
  expect(app.get(Service).env).toEqual({ REGION: 'us' })
})

test('the result is frozen when it is an object, and returned as it is when it is not', () => {
  const settings = parseConfig(z.object({ PORT: z.coerce.number() }), { source: { PORT: '80' } })
  expect(Object.isFrozen(settings)).toBe(true)
  expect(
    parseConfig(
      schemaOf(() => ({ value: 'plain' })),
      { source: {} },
    ),
  ).toBe('plain')
  expect(
    parseConfig(
      schemaOf(() => ({ value: null })),
      { source: {} },
    ),
  ).toBeNull()
})

test('the error names the configuration and the path of each problem', () => {
  const nested = z.object({ db: z.object({ url: z.string(), pool: z.array(z.number()) }) })
  const parse = () => parseConfig(nested, { name: 'settings', source: { db: { pool: [1, 'two'] } } })
  expect(parse).toThrow(ConfigError)
  expect(parse).toThrow(/^hino: invalid settings:\n {2}db\.url: .+\n {2}db\.pool\.1: /)
  try {
    parse()
  } catch (error) {
    expect((error as ConfigError).name).toBe('ConfigError')
    expect((error as ConfigError).issues.map((issue) => issue.path)).toEqual(['db.url', 'db.pool.1'])
  }
})

test('a problem with the whole value, or a path of segment objects, is still listed', () => {
  const schema = schemaOf<never>(() => ({
    issues: [{ message: 'must be an object' }, { message: 'is required', path: [{ key: 'db' }, 'url'] }],
  }))
  expect(() => parseConfig(schema, { source: {} })).toThrow(
    'hino: invalid configuration:\n  (root): must be an object\n  db.url: is required',
  )
})

test('a schema that validates asynchronously is refused', () => {
  const schema = schemaOf(async (value) => ({ value }))
  expect(() => parseConfig(schema, { name: 'environment', source: {} })).toThrow(
    'hino: the schema for environment must validate synchronously.',
  )
})

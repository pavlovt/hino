import { ConfigError, parseConfig } from 'hinojs'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'
import { Env, EnvSchema, options } from './app.js'

test('a test gives the configuration as a value', async () => {
  const app = await createTestApp({
    ...options,
    overrides: [
      {
        provide: Env,
        useValue: { PORT: 0, PAGE_SIZE: 5, LOG_LEVEL: 'error', PUBLIC_URL: 'https://api.example.com' },
      },
    ],
  })

  expect(await (await app.request('/settings')).json()).toEqual({
    pageSize: 5,
    logLevel: 'error',
    self: 'https://api.example.com/settings',
  })
})

test('values are coerced and defaulted, and every wrong variable is reported at once', () => {
  const env = parseConfig(EnvSchema, { source: { PUBLIC_URL: 'https://example.com', PAGE_SIZE: '50' } })
  expect(env).toEqual({ PORT: 3000, PAGE_SIZE: 50, LOG_LEVEL: 'info', PUBLIC_URL: 'https://example.com' })

  let error: unknown
  try {
    parseConfig(EnvSchema, { name: 'environment', source: { PAGE_SIZE: '500', LOG_LEVEL: 'loud' } })
  } catch (caught) {
    error = caught
  }
  expect(error).toBeInstanceOf(ConfigError)
  expect((error as ConfigError).issues.map((issue) => issue.path)).toEqual([
    'PAGE_SIZE',
    'LOG_LEVEL',
    'PUBLIC_URL',
  ])
})

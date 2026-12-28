import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  ConsoleLogger,
  Controller,
  createApp,
  Get,
  HttpException,
  type LogFields,
  Logger,
} from '../src/index.js'
import { withFields } from '../src/logger.js'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the line that is written when the fields cannot be', () => {
  const broken = {
    get value(): string {
      throw new Error('no connection to redis://app:hunter2@cache')
    },
  }

  test('has no password of a URL, and no text without an end', () => {
    const written = vi.spyOn(console, 'error').mockImplementation(() => {})
    new ConsoleLogger().error(`redis://app:hunter2@cache ${'x'.repeat(20_000)}`, broken)
    const line = JSON.parse(written.mock.calls[0]![0] as string)
    expect(line.logError).toContain('The fields could not be written')
    expect(JSON.stringify(line)).not.toContain('hunter2')
    expect(line.message.length).toBeLessThan(10_100)
  })
})

describe('the fields of a child logger', () => {
  class Kept extends Logger {
    readonly lines: LogFields[] = []
    debug(): void {}
    warn(): void {}
    error(): void {}
    info(_message: string, fields?: LogFields): void {
      this.lines.push({ ...fields })
    }
  }

  test('win over those of a plugin, and those of the line over both', () => {
    const kept = new Kept()
    const logger = withFields(kept, [{ logFields: () => ({ traceId: 'plugin', spanId: 'plugin' }) }])
    logger.child({ traceId: 'child' }).info('one')
    logger.child({ traceId: 'child' }).child({ other: 1 }).info('two')
    logger.child({ traceId: 'child' }).info('three', { traceId: 'line' })
    logger.info('four')
    expect(kept.lines).toEqual([
      { traceId: 'child', spanId: 'plugin' },
      { traceId: 'child', spanId: 'plugin', other: 1 },
      { traceId: 'line', spanId: 'plugin' },
      { traceId: 'plugin', spanId: 'plugin' },
    ])
  })

  test('one that is undefined takes nothing of a plugin away', () => {
    const kept = new Kept()
    const logger = withFields(kept, [{ logFields: () => ({ traceId: 'plugin' }) }])
    logger.child({ traceId: undefined }).info('one')
    expect(kept.lines).toEqual([{ traceId: 'plugin' }])
  })
})

test('an error that cannot be read is logged with the title of its status', async () => {
  const lines: unknown[] = []
  class Kept extends Logger {
    debug(): void {}
    info(): void {}
    warn(): void {}
    error(message: string): void {
      lines.push(message)
    }
  }
  @Controller()
  class Broken {
    @Get('broken')
    broken() {
      const error = new HttpException('Nothing to say', 503)
      const cause = new Proxy(
        {},
        {
          getPrototypeOf() {
            throw new Error('not to be read')
          },
        },
      )
      Object.assign(error, { cause })
      throw error
    }
  }
  const app = await createApp({ controllers: [Broken], logger: new Kept() })
  expect((await app.request('/broken')).status).toBe(503)
  expect(lines).toEqual(['Service Unavailable'])
  await app.close()
})

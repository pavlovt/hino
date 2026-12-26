import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'

const root = resolve('.')

/**
 * Compiles a copy of `src` in which the fields of a log line may be plain values and what
 * `forLog()` returns, and nothing whose type is `unknown` or an error. So the compiler finds an
 * error that goes to the logger as it came, whatever its field is called and wherever the fields
 * were put together. `any` is the one thing that it lets through.
 */
function unclean(name: string, more: Record<string, string> = {}): string[] {
  const out = join(root, '.tmp', name)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  cpSync(join(root, 'src'), join(out, 'src'), { recursive: true })
  const logger = join(out, 'src/logger.ts')
  const loose = 'export type LogFields = Record<string, unknown>\n'
  const text = readFileSync(logger, 'utf8')
  expect(text).toContain(loose)
  writeFileSync(
    logger,
    text.replace(
      loose,
      `type Plain = string | number | boolean | null | undefined | import('./error-for-log.js').ForLog |
         readonly Plain[] | { readonly [key: string]: Plain }
       export type LogFields = Record<string, Plain>\n`,
    ),
  )
  for (const [file, content] of Object.entries(more)) writeFileSync(join(out, 'src', file), content)
  writeFileSync(
    join(out, 'tsconfig.json'),
    JSON.stringify({
      extends: '../../tsconfig.json',
      include: ['./src/**/*.ts'],
      compilerOptions: { noEmit: true },
    }),
  )
  const { stdout } = spawnSync(
    process.execPath,
    [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(out, 'tsconfig.json'), '--pretty', 'false'],
    { cwd: root, encoding: 'utf8' },
  )
  rmSync(out, { recursive: true, force: true })
  // The logger itself takes what an application gives it.
  return stdout.split('\n').filter((line) => /error TS/.test(line) && !/src[\\/]logger\.ts/.test(line))
}

test('no error goes to the logger as it came', { timeout: 120_000 }, () => {
  for (const file of readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts')) continue
    const text = readFileSync(join(root, 'src', file), 'utf8')
    // Spread into a line's fields, this type is lost to the compiler. It is `LogFields` there.
    expect(text, file).not.toMatch(/(?<!const )\b(?:fields|more)\??: Record<string, unknown>/)
  }
  expect(unclean('log-fields')).toEqual([])
})

test('the check finds every way to write it', { timeout: 120_000 }, () => {
  const found = unclean('log-fields-found', {
    'found.ts': `import { forLog } from './error-for-log.js'
import type { Logger } from './logger.js'
export function log(logger: Logger, c: any, error: unknown, made: Error) {
  logger.error('ok', { error: forLog(error), n: 1, list: ['a'], inside: { error: forLog(made) } })
  logger.error('1', { error })
  logger.warn('2', { reason: made })
  const fields = { queue: 'q', failure: error }
  logger.error('3', fields)
  logger
    .forRequest(c)
    .error('4', {
      list: [made],
    })
  logger.info('5', { ...fields })
  logger.child({ error: made }).debug('6')
  logger.debug('7', { inside: { cause: made.cause } })
}
`,
  })
  const lines = found.flatMap((line) => Number(/found\.ts\((\d+)/.exec(line)?.[1] ?? 0) || [])
  expect([...new Set(lines)]).toEqual([5, 6, 8, 12, 14, 15, 16])
})

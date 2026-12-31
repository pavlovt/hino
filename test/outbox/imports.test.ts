// What each entry of the outbox loads: an application on Kysely or Prisma need not install Drizzle, and the
// core loads none of the three.
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const run = promisify(execFile)
const root = fileURLToPath(new URL('../..', import.meta.url))

/** Imports the source file in a process of its own, in which `missing` cannot be resolved, as if not installed. */
const load = (file: string, missing: string) => {
  const hooks = `import { registerHooks } from 'node:module'
    registerHooks({ resolve(specifier, context, next) {
      if (/^(${missing})(\\/|$)/.test(specifier)) throw new Error('not installed: ' + specifier)
      return next(specifier, context)
    } })`
  return run(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      `data:text/javascript,${encodeURIComponent(hooks)}`,
      '--input-type=module',
      '--eval',
      `await import(${JSON.stringify(`./src/${file}`)})`,
    ],
    { cwd: root },
  )
}

test.each([
  ['index.ts', 'drizzle-orm|kysely|@prisma'],
  ['outbox/sql.ts', 'drizzle-orm|kysely|@prisma'],
  ['outbox/prisma.ts', 'drizzle-orm|kysely|@prisma'],
  ['outbox/kysely.ts', 'drizzle-orm|@prisma'],
])(
  '%s loads where %s are not installed',
  async (file, missing) => {
    await expect(load(file, missing)).resolves.toBeDefined()
  },
  30_000,
)

// So that the test above would fail if the entry did load Drizzle.
test('hinojs/outbox does need Drizzle', async () => {
  await expect(load('outbox/index.ts', 'drizzle-orm')).rejects.toThrow('not installed: drizzle-orm')
}, 30_000)

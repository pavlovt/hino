// What a Worker needs to be bundled: `npm install hinojs hono`, and of the optional packages only those that
// it uses. In a folder outside of the repository, where nothing else is found.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../', import.meta.url))
const wrangler = join(
  dirname(createRequire(import.meta.url).resolve('wrangler/package.json')),
  'bin/wrangler.js',
)

/** A part of a message that only the scheduler has. */
const SCHEDULER = 'no @Cron() has the expression'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'hino-worker-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

/** Bundles as `wrangler deploy` does, and returns the Worker. It calls nobody. */
function bundle(source: string, installed: string[] = []): string {
  const modules = join(folder, 'node_modules')
  cpSync(join(root, 'dist'), join(modules, 'hinojs/dist'), { recursive: true })
  cpSync(join(root, 'package.json'), join(modules, 'hinojs/package.json'))
  for (const name of ['hono', '@standard-schema/spec', ...installed]) {
    // Of pnpm's folders, without what is beside the package in them.
    const from = realpathSync(join(root, 'node_modules', name))
    cpSync(from, join(modules, name), {
      recursive: true,
      filter: (path) => !path.slice(from.length).includes('node_modules'),
    })
  }
  writeFileSync(join(folder, 'worker.ts'), source)
  writeFileSync(
    join(folder, 'wrangler.json'),
    JSON.stringify({
      name: 'worker',
      main: 'worker.ts',
      compatibility_date: '2026-12-01',
      compatibility_flags: ['nodejs_compat'],
    }),
  )
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [wrangler, 'deploy', '--dry-run', '--outdir', 'out'],
    {
      cwd: folder,
      encoding: 'utf8',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    },
  )
  expect(status, `${stdout}${stderr}`).toBe(0)
  expect(`${stdout}${stderr}`).not.toMatch(/could not resolve/i)
  return readFileSync(join(folder, 'out/worker.js'), 'utf8')
}

it('the smallest one needs hinojs and hono, and does not carry the scheduler', () => {
  const worker = bundle(`
    import { createWorker } from 'hinojs/cloudflare'
    export { HinoStore } from 'hinojs/cloudflare/objects'
    export default createWorker(() => ({}))
  `)
  expect(worker.includes(SCHEDULER)).toBe(false)
})

it('the plugins that have no package of their own need none', () => {
  const entries = [
    ...[
      'auth',
      'auth/jwt',
      'brace-auth',
      'cache',
      'events',
      'i18n',
      'idempotency',
      'lock',
      'mail',
      'openapi',
    ],
    ...['queue', 'rate-limit', 'resilience', 'schedule', 'storage', 'webhooks', 'ws'],
  ]
  bundle(`
    import { createWorker } from 'hinojs/cloudflare'
    ${entries.map((entry, i) => `import * as e${i} from 'hinojs/${entry}'`).join('\n')}
    console.log(${entries.map((_, i) => `e${i}`).join()})
    export default createWorker(() => ({}))
  `)
})

it('with schedule() and croner', () => {
  const worker = bundle(
    `
    import { createWorker } from 'hinojs/cloudflare'
    import { schedule } from 'hinojs/schedule'
    export default createWorker(() => ({ plugins: [schedule()] }))
  `,
    ['croner'],
  )
  expect(worker.includes(SCHEDULER)).toBe(true)
})

it('a database needs drizzle-orm, and not PGlite', () => {
  bundle(
    `
    import { createWorker } from 'hinojs/cloudflare'
    import * as database from 'hinojs/drizzle'
    import * as outbox from 'hinojs/outbox'
    console.log(database, outbox)
    export default createWorker(() => ({}))
  `,
    ['drizzle-orm'],
  )
})

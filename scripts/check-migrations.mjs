// Checks the migrations of examples/drizzle without a database:
//   - `drizzle-kit check`: the migration history is consistent.
//   - `drizzle-kit generate` writes nothing: the migrations match schema.ts.
// Run with `pnpm check:migrations`.
import { spawnSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const example = join(root, 'examples/drizzle')
const kit = join(root, 'node_modules/drizzle-kit/bin.js')

function run(...args) {
  const result = spawnSync(process.execPath, [kit, ...args], { cwd: example, encoding: 'utf8' })
  if (result.status !== 0) {
    console.error(`${result.stdout}${result.stderr}`)
    console.error(`check-migrations: drizzle-kit ${args.join(' ')} failed.`)
    process.exit(1)
  }
}

run('check')
const before = readdirSync(join(example, 'migrations'))
run('generate', '--name=unexpected')
const added = readdirSync(join(example, 'migrations')).filter((name) => !before.includes(name))
if (added.length) {
  for (const name of added) rmSync(join(example, 'migrations', name), { recursive: true })
  console.error(
    'check-migrations: examples/drizzle/schema.ts has changes that no migration holds.\n' +
      'Run `drizzle-kit generate --name=<what changed>` in examples/drizzle and commit the result.',
  )
  process.exit(1)
}
console.log(`check-migrations: ${before.length} migration(s), consistent and up to date with schema.ts.`)

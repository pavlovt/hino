// Checks the migrations of the examples that have a database, without a database:
//   - `drizzle-kit check`: the migration history is consistent.
//   - `drizzle-kit generate` writes nothing: the migrations match schema.ts.
// Run with `pnpm check:migrations`.
import { spawnSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const kit = join(root, 'node_modules/drizzle-kit/bin.js')

// The schemas of examples/outbox, examples/orders, examples/shop and examples/sqlite import `hinojs/outbox`, and Drizzle Kit looks for the package as it
// is installed: here that is `dist`, which must be the source of now.
const tsc = join(root, 'node_modules/typescript/bin/tsc')
const built = spawnSync(process.execPath, [tsc, '-p', join(root, 'tsconfig.build.json')], {
  cwd: root,
  encoding: 'utf8',
})
if (built.status !== 0) {
  console.error(built.error ? built.error.message : `${built.stdout}${built.stderr}`)
  console.error('check-migrations: the package does not build.')
  process.exit(1)
}

const examples = [
  'drizzle',
  'repository',
  'outbox',
  'better-auth',
  'shop',
  'helpdesk',
  'orders',
  'deployment',
  'sqlite',
].map((name) => `examples/${name}`)
for (const name of examples) {
  const example = join(root, name)
  const run = (...args) => {
    const result = spawnSync(process.execPath, [kit, ...args], { cwd: example, encoding: 'utf8' })
    if (result.status !== 0) {
      console.error(result.error ? result.error.message : `${result.stdout}${result.stderr}`)
      console.error(`check-migrations: drizzle-kit ${args.join(' ')} failed in ${name}.`)
      process.exit(1)
    }
  }

  run('check')
  const before = readdirSync(join(example, 'migrations'))
  run('generate', '--name=unexpected')
  const added = readdirSync(join(example, 'migrations')).filter((entry) => !before.includes(entry))
  if (added.length) {
    for (const entry of added) rmSync(join(example, 'migrations', entry), { recursive: true })
    console.error(
      `check-migrations: ${name}/schema.ts has changes that no migration holds.\n` +
        `Run \`drizzle-kit generate --name=<what changed>\` in ${name} and commit the result.`,
    )
    process.exit(1)
  }
  console.log(
    `check-migrations: ${name}: ${before.length} migration(s), consistent and up to date with schema.ts.`,
  )
}

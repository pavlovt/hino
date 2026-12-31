// The lowest version of each peer range of `package.json`, installed and tested: a lower bound that
// no test ran is a guess. It works on a copy of the repository, so `package.json`, the lockfile and
// `node_modules` here stay as they are.
//
//   pnpm check:lowest            the copy is made in the temporary folder and removed at the end
//   pnpm check:lowest <folder>   the copy is made there and left
//
// The tests that need Redis or a mail server run where REDIS_URL and MAILPIT_* name one.

import { execFileSync, execSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const given = process.argv[2]
const copy = given ? resolve(given) : mkdtempSync(join(tmpdir(), 'hino-lowest-'))

// Left out, since each of them is about a tool of this repository and not about a range:
const FILES = [
  'test/create-hinojs.test.ts', // the template asks for the versions that the repository installs
  'test/otel/server.test.ts', // @opentelemetry/instrumentation-http needs a newer API than the lowest
  'examples/prisma/**', // @electric-sql/pglite-socket needs a newer PGlite than the lowest
]
const TESTS = [
  'a real error of Drizzle and PostgreSQL keeps what finds the query', // what an old PGlite puts in an error
  'has the limits and the types of each file', // zod before 4.3 writes two file types as `anyOf`
  '09-catalogue-document', // the same, in a task of eval/
]

try {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  })
  for (const file of files.split('\0')) {
    if (file === '' || !existsSync(join(root, file))) continue
    mkdirSync(dirname(join(copy, file)), { recursive: true })
    cpSync(join(root, file), join(copy, file))
  }

  const manifest = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8'))
  const lowest = {}
  for (const [name, range] of Object.entries(manifest.peerDependencies)) {
    const version = /^(?:\^|~|>=)(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(range)?.[1]
    if (!version) throw new Error(`check-lowest: the range of ${name}, "${range}", has no lowest version`)
    lowest[name] = version
    manifest.devDependencies[name] = version
  }
  writeFileSync(join(copy, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)

  const run = (command) => execSync(command, { cwd: copy, stdio: 'inherit' })
  run('pnpm install --no-frozen-lockfile')
  for (const [name, version] of Object.entries(lowest)) {
    const installed = JSON.parse(readFileSync(join(copy, 'node_modules', name, 'package.json'), 'utf8'))
    if (installed.version !== version) {
      throw new Error(`check-lowest: ${name} is ${installed.version}, not ${version}`)
    }
  }
  run('pnpm generate')
  // Without a shell, which would read the characters of the pattern.
  execFileSync(
    process.execPath,
    [
      join(copy, 'node_modules/vitest/vitest.mjs'),
      'run',
      ...FILES.map((file) => `--exclude=${file}`),
      `--testNamePattern=^(?!.*(${TESTS.join('|')})).*`,
      // Old versions of the tools are slow to start.
      '--testTimeout=60000',
      '--hookTimeout=60000',
    ],
    { cwd: copy, stdio: 'inherit' },
  )
  console.log(`check-lowest: the tests pass on ${Object.keys(lowest).length} peers at their lowest version.`)
} finally {
  if (!given) rmSync(copy, { recursive: true, force: true })
}

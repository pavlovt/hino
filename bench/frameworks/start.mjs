// `pnpm bench:frameworks`: packs Hino, installs, compiles, and runs with plain Node.
//   --check          only the contract tests of every variant
//   --report         tables and charts from a result, without measuring
//   --only a,b       some variants
//   --no-database    without the requests that need PostgreSQL
//   --no-setup       neither pack nor install: with what is there from the last time
// All others are for load/main.ts and report/main.ts: see README.md.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const here = fileURLToPath(new URL('./', import.meta.url))
const root = join(here, '../..')
const tmp = join(here, '.tmp')

// `pnpm bench:frameworks -- --short` hands on the `--` too.
const args = process.argv.slice(2).filter((arg) => arg !== '--')
const { values: options } = parseArgs({
  args,
  options: {
    check: { type: 'boolean' },
    report: { type: 'boolean' },
    only: { type: 'string' },
    database: { type: 'boolean', default: true },
    setup: { type: 'boolean', default: true },
  },
  allowNegative: true,
  strict: false, // the program that is started knows the others
})
const program = options.check === true ? 'contract' : options.report ? 'report' : 'load'

// A folder with a tsconfig.json is a variant.
const all = readdirSync(join(here, 'variants')).filter((name) =>
  existsSync(join(here, 'variants', name, 'tsconfig.json')),
)
const variants = options.only?.split(',') ?? all
const unknown = variants.filter((name) => !all.includes(name))
if (unknown.length > 0) {
  console.error(`There is no variant ${unknown.join(', ')}. There are: ${all.join(', ')}`)
  process.exit(1)
}

function step(name, command, args, { cwd = here, shell = false } = {}) {
  const started = performance.now()
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, shell, encoding: 'utf8' })
  if (status !== 0) {
    console.error(`${name} failed\n${stdout ?? ''}${stderr ?? ''}${error?.message ?? ''}`)
    process.exit(1)
  }
  console.log(`${name}: ${((performance.now() - started) / 1000).toFixed(1)} s`)
}

/** What the package is made of. */
function sources() {
  const files = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  const hash = createHash('sha256')
  for (const file of [...files, join(root, 'package.json')]) hash.update(file).update(readFileSync(file))
  return hash.digest('hex')
}

function readIf(file) {
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

if (options.setup && program !== 'report') {
  // The package as npm would get it, and not the folder of the repository: its node_modules has other
  // versions. It is unpacked beside the project's node_modules, where it finds its peers, and linked: a
  // tarball would stand in the lockfile with its hash, which every change of Hino changes.
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  // pnpm is a .cmd file on Windows, which only a shell runs. These commands have no input in them.
  step('Pack Hino', 'pnpm pack --pack-destination bench/frameworks/.tmp', [], { cwd: root, shell: true })
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  step('Unpack it', 'tar', ['-xzf', `hinojs-${version}.tgz`], { cwd: tmp })
  renameSync(join(tmp, 'package'), join(tmp, 'hinojs'))
  writeFileSync(join(tmp, 'packed.txt'), sources())
  step('Install', 'pnpm install --frozen-lockfile', [], { shell: true })
}

if (!options.setup && program !== 'report' && readIf(join(tmp, 'packed.txt')) !== sources()) {
  console.error('The packed Hino is not made of this src/, or there is none. Run it once without --no-setup')
  process.exit(1)
}

const tsc = join(here, 'node_modules/typescript/bin/tsc')
const programs = program === 'load' ? ['contract', 'load'] : [program]
// The rates of the latencies come from all variants of the main table, whatever `--only` says.
const isMain = (name) =>
  JSON.parse(readFileSync(join(here, 'variants', name, 'variant.json'), 'utf8')).table === 'main'
const needed = program === 'load' ? all.filter((name) => variants.includes(name) || isMain(name)) : variants
const projects = program === 'report' ? programs : [...programs, ...needed.map((name) => `variants/${name}`)]
for (const project of projects) {
  // A file that is gone must not stay. Only these folders: a report may be made while a run measures.
  rmSync(join(tmp, 'build', project.split('/').at(-1)), { recursive: true, force: true })
  step(`Compile ${project}`, process.execPath, [tsc, '-p', project])
}

const child = spawn(
  process.execPath,
  [join(tmp, `build/${program}/frameworks/${program}/main.js`), ...args],
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      BENCH_VARIANTS: variants.join(),
      BENCH_ALL_VARIANTS: all.join(),
      ...(!options.database && { BENCH_NO_DATABASE: '1' }),
    },
  },
)
// Ctrl+C reaches the child too, which removes its container first.
process.on('SIGINT', () => {})
child.on('exit', (code) => process.exit(code ?? 1))

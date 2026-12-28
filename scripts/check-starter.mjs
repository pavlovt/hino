// Checks the project that `pnpm create hinojs` makes, as someone who runs it gets it:
//   - packs hino and makes a project from packages/create-hinojs in a temporary folder,
//   - installs it with the packed hino (the other packages come from the registry),
//   - runs its `typecheck`, `test` and `build`, then starts the built app and calls it.
// Run with `pnpm check:starter`. It needs the network, and takes about a minute.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const work = mkdtempSync(join(tmpdir(), 'hino-starter-'))
const project = join(work, 'my-app')
const windows = process.platform === 'win32'

/** The started app, while it runs: a failure must not leave it behind. */
let running

/**
 * Stops the started app and waits until it is gone. Its working directory is the project,
 * and Windows does not remove a folder that a live process still stands in (EBUSY).
 */
async function stop() {
  const server = running
  running = undefined
  if (!server || server.exitCode !== null || server.signalCode !== null) return
  const gone = new Promise((resolve) => server.once('exit', resolve))
  server.kill()
  await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 10_000))])
}

/** Removes the temporary folder. What is left in it is not a failure of the starter. */
function cleanUp() {
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (error) {
    console.warn(`check-starter: could not remove ${work}: ${error.message}`)
  }
}

async function fail(message, output = '') {
  await stop()
  if (output) console.error(output)
  console.error(`check-starter: ${message}`)
  cleanUp()
  process.exit(1)
}

async function run(step, command, args, cwd) {
  // pnpm is a .cmd file on Windows, which only a shell runs, and a shell takes one line.
  // Node is run as it is: its path may have a space.
  const result =
    windows && command === 'pnpm'
      ? spawnSync([command, ...args.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg))].join(' '), {
          cwd,
          encoding: 'utf8',
          shell: true,
        })
      : spawnSync(command, args, { cwd, encoding: 'utf8' })
  // A command that could not be started has no output and no status, only the error.
  if (result.error) return fail(`${step} could not run: ${result.error.message}`)
  if (result.status !== 0) return fail(`${step} failed.`, `${result.stdout}${result.stderr}`)
  console.log(`ok   ${step}`)
}

await run('pack hino', 'pnpm', ['pack', '--pack-destination', work], root)
const tarball = readdirSync(work).find((name) => name.endsWith('.tgz'))
if (!tarball) await fail('pnpm pack wrote no tarball.')

await run(
  'create the project',
  process.execPath,
  [join(root, 'packages/create-hinojs/index.js'), project],
  work,
)
const manifestPath = join(project, 'package.json')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (manifest.dependencies.hinojs !== `^${version}`)
  await fail(`the project asks for hino ${manifest.dependencies.hinojs}.`)
// Not published yet, and the check is of this commit: install the tarball in its place.
manifest.dependencies.hinojs = `file:${join(work, tarball).replaceAll('\\', '/')}`
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

await run('install', 'pnpm', ['install'], project)
await run('typecheck', 'pnpm', ['typecheck'], project)
await run('test', 'pnpm', ['test'], project)
await run('build', 'pnpm', ['build'], project)
await run('run a task', 'pnpm', ['task', 'hello', '--name', 'Ada'], project)

// The built app, as `start` runs it.
const port = 3000 + Math.floor(Math.random() * 2000)
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: project,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
running = server
let log = ''
server.stdout.on('data', (chunk) => (log += chunk))
server.stderr.on('data', (chunk) => (log += chunk))
try {
  let greeting
  for (let attempt = 0; attempt < 50 && !greeting; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    greeting = await fetch(`http://127.0.0.1:${port}/hello/Ada`)
      .then((response) => response.json())
      .catch(() => undefined)
  }
  if (greeting?.message !== 'Hello, Ada')
    await fail(`GET /hello/Ada answered ${JSON.stringify(greeting)}.`, log)
  const health = await fetch(`http://127.0.0.1:${port}/health`)
  if (health.status !== 200) await fail(`GET /health answered ${health.status}.`, log)
  console.log('ok   start, GET /hello/Ada and GET /health')
} finally {
  await stop()
}

cleanUp()
console.log('check-starter: the project installs, type-checks, passes its tests, builds and runs.')

// Checks the image of examples/deployment, as the guide docs/deployment.md describes it:
//   - builds it with the Dockerfile that the reader gets and with the hinojs of this commit,
//   - runs the migrations, the server and the worker against a PostgreSQL and a Redis,
//   - checks the probes, the user, process 1, and what is in the image,
//   - sends SIGTERM during a slow request and during a job: neither is lost, and the exit code is 0.
// Run with `pnpm check:image`. It needs Docker and the network, and takes one to three minutes.
// `--keep` leaves the image, to try the manifests with: see examples/deployment/README.md.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const example = join(root, 'examples/deployment')
const work = mkdtempSync(join(tmpdir(), 'hino-image-'))
const context = join(work, 'deployment')
const name = process.env.CHECK_IMAGE_NAME ?? 'hino-check-image'
const image = `${name}:latest`
const keep = process.argv.includes('--keep')

// The same images as in .github/workflows/ci.yml.
const POSTGRES = 'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325'
const REDIS = 'redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe'
const containers = ['postgres', 'redis', 'migrate', 'web', 'worker', 'stuck'].map((part) => `${name}-${part}`)

function docker(...args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (result.error) throw new Error(`docker could not run: ${result.error.message}`)
  if (result.status !== 0)
    throw new Error(`docker ${args.join(' ')} failed.\n${result.stdout}${result.stderr}`)
  return result.stdout.trim()
}

/** npm and pnpm are .cmd files on Windows, which only a shell runs. No argument here has a space. */
function run(command, cwd) {
  const result = spawnSync(command, { cwd, encoding: 'utf8', shell: true })
  if (result.status !== 0) throw new Error(`${command} failed.\n${result.stdout}${result.stderr}`)
}

function cleanUp() {
  spawnSync('docker', ['rm', '-fv', ...containers])
  spawnSync('docker', ['network', 'rm', name])
  if (!keep) spawnSync('docker', ['image', 'rm', image])
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

const ok = (message) => console.log(`ok   ${message}`)

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

async function until(what, seconds, check) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const result = await check()
    if (result) return result
    if (Date.now() > end) throw new Error(`${what}: not after ${seconds} seconds.`)
    await sleep(200)
  }
}

/** Starts a container as the manifests do: nothing to write to, no capabilities. */
function start(part, command, env = {}) {
  const settings = {
    DATABASE_URL: `postgres://postgres:check@${name}-postgres:5432/postgres`,
    REDIS_URL: `redis://${name}-redis:6379`,
    ...env,
  }
  docker(
    ...['run', '--detach', '--name', `${name}-${part}`, '--network', name, '--publish', '127.0.0.1::3000'],
    ...['--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
    ...Object.entries(settings).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
    image,
    ...command,
  )
}

const addressOf = (part) => `http://${docker('port', `${name}-${part}`, '3000/tcp').split('\n')[0].trim()}`
const statusOf = (url) =>
  fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
    (response) => response.status,
    () => 0,
  )
const ready = (part) =>
  until(`${part} is ready`, 60, async () => (await statusOf(`${addressOf(part)}/health/ready`)) === 200)

/** Waits for the end of a container and gives its exit code. */
async function exitOf(part, seconds) {
  const state = await until(`${part} has ended`, seconds, () => {
    const { Running, ExitCode } = JSON.parse(
      docker('inspect', '--format', '{{json .State}}', `${name}-${part}`),
    )
    return Running ? undefined : { code: ExitCode }
  })
  return state.code
}

const sql = (text) => docker('exec', `${name}-postgres`, 'psql', '-qtAU', 'postgres', '-c', text)

/** Makes whatever uses the table wait: this is what makes a request or a job slow. */
function lockTable(mode, seconds) {
  docker(
    ...['exec', '--detach', `${name}-postgres`, 'psql', '-qU', 'postgres'],
    ...['-c', `begin; lock table texts in ${mode} mode; select pg_sleep(${seconds}); commit`],
  )
}

/** Sends the headers and half of the body. `finish` sends the rest and gives the answer. */
function slowUpload(url, body) {
  const request = http.request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    agent: false,
  })
  const answer = new Promise((resolve) => {
    request.on('response', (response) => resolve(response.resume().statusCode))
    request.on('error', (error) => resolve(error.message))
  })
  request.write(body.slice(0, 5))
  return {
    finish() {
      request.end(body.slice(5))
      return answer
    },
  }
}

/** Copies the example and gives it what a project of its own has: a hinojs to install, and a lockfile. */
function prepare() {
  run(`pnpm pack --pack-destination ${JSON.stringify(work)}`, root)
  const tarball = readdirSync(work).find((entry) => entry.endsWith('.tgz'))
  cpSync(example, context, {
    recursive: true,
    filter: (path) => !['node_modules', 'dist'].includes(basename(path)),
  })
  cpSync(join(work, tarball), join(context, 'hinojs.tgz'))
  const manifest = JSON.parse(readFileSync(join(context, 'package.json'), 'utf8'))
  manifest.dependencies.hinojs = 'file:hinojs.tgz'
  writeFileSync(join(context, 'package.json'), JSON.stringify(manifest, null, 2))
  run('npm install --package-lock-only --ignore-scripts --no-audit --no-fund', context)

  // The one difference to the Dockerfile of the example: the packed hinojs, where a project has the registry.
  const dockerfile = readFileSync(join(context, 'Dockerfile'), 'utf8')
  const line = 'COPY package.json package-lock.json ./\n'
  expect(dockerfile.split(line).length === 2, `the Dockerfile has no line \`${line.trim()}\`, or two.`)
  writeFileSync(join(context, 'Dockerfile'), dockerfile.replace(line, `${line}COPY hinojs.tgz ./\n`))
}

async function services() {
  docker('network', 'create', name)
  // In memory, and without waiting for a disk: it is gone in a minute.
  docker(
    ...[
      'run',
      '--detach',
      '--name',
      `${name}-postgres`,
      '--network',
      name,
      '--env',
      'POSTGRES_PASSWORD=check',
    ],
    ...['--tmpfs', '/var/lib/postgresql/data', POSTGRES, '-c', 'fsync=off'],
  )
  docker('run', '--detach', '--name', `${name}-redis`, '--network', name, REDIS)
  // Over TCP: while it creates its files, the server listens on a local socket alone.
  await until('PostgreSQL answers', 90, () => {
    const args = ['exec', `${name}-postgres`, 'pg_isready', '-q', '-h', '127.0.0.1']
    return spawnSync('docker', args).status === 0
  })
}

async function checkMigration() {
  start('migrate', ['node', 'dist/migrate.js'])
  expect((await exitOf('migrate', 60)) === 0, 'the migration failed.')
  // Again, as for a release that has no new migration.
  docker('start', `${name}-migrate`)
  expect((await exitOf('migrate', 60)) === 0, 'the migration failed when there was nothing to do.')
  ok('the migration runs, and again with nothing to do')
}

function checkContents() {
  const inside = (part, ...command) => docker('exec', `${name}-${part}`, ...command)
  const processOne = inside('web', 'cat', '/proc/1/cmdline').replaceAll('\0', ' ').trim()
  expect(processOne === 'node dist/main.js', `process 1 of the server is \`${processOne}\`.`)
  const uid = /^Uid:\s+(\d+)/m.exec(inside('web', 'cat', '/proc/1/status'))?.[1]
  expect(uid === '1000', `process 1 runs as user ${uid}.`)
  ok('process 1 is node, and not root')

  const files = inside('web', 'find', '/app', '-maxdepth', '3', '-not', '-path', '*/node_modules/*/*').split(
    '\n',
  )
  const unwanted = files.filter((path) =>
    /\/(typescript|drizzle-kit|k8s|Dockerfile|app\.ts|hinojs\.tgz)$|\.test\./.test(path),
  )
  expect(unwanted.length === 0, `in the image, and not for it: ${unwanted.join(', ')}`)
  ok('no compiler, no sources and no tests in the image')
}

async function checkJob() {
  const added = await fetch(`${addressOf('web')}/texts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'one two three' }),
  })
  expect(added.status === 202, `POST /texts answered ${added.status}.`)
  const { id } = await added.json()
  const words = () =>
    fetch(`${addressOf('web')}/texts/${id}`).then(async (response) => (await response.json()).words)
  await until('the worker has counted the words', 20, async () => (await words()) === 3)
  ok('a request adds a job, and the worker does it')
  return id
}

/** main.ts: 5 seconds in which it still serves, then up to 10 for the requests in flight. */
async function checkServerShutdown(id) {
  const web = addressOf('web')
  lockTable('access exclusive', 8)
  await until('the table is locked', 5, () =>
    sql(
      "select 1 from pg_locks where mode = 'AccessExclusiveLock' and granted and relation = 'texts'::regclass",
    ),
  )
  const query = fetch(`${web}/texts/${id}`).then(
    (response) => response.status,
    (error) => error.message,
  )
  const upload = slowUpload(`${web}/texts`, JSON.stringify({ text: 'sent slowly' }))
  await sleep(500)

  const started = Date.now()
  docker('kill', '--signal', 'SIGTERM', `${name}-web`)
  await until(
    'the server says that it is not ready',
    3,
    async () => (await statusOf(`${web}/health/ready`)) === 503,
  )
  expect((await statusOf(`${web}/health/live`)) === 200, 'a request during shutdownDelay was refused.')
  ok('after SIGTERM it is not ready, and still answers')

  await until('new connections are refused', 8, async () => (await statusOf(`${web}/health/live`)) === 0)
  const refusedAfter = Date.now() - started
  const [slow, sent] = await Promise.all([query, upload.finish()])
  expect(slow === 200, `the slow request ended with ${slow}.`)
  expect(sent === 202, `the slow upload ended with ${sent}.`)

  const code = await exitOf('web', 30)
  const took = Date.now() - started
  const log = docker('logs', `${name}-web`)
  expect(code === 0, `the server ended with code ${code}.\n${log}`)
  expect(took < 25_000, `the shutdown took ${took} ms, more than the 25 seconds that main.ts allows.`)
  ok(
    `new connections refused after ${refusedAfter} ms, the two slow requests answered, exit code 0 after ${took} ms`,
  )
}

async function checkWorkerShutdown() {
  // The job waits in the queue until the table is locked, so that the signal finds it at work.
  docker('pause', `${name}-worker`)
  const response = await fetch(`${addressOf('web')}/texts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'a job that takes long' }),
  })
  const { id } = await response.json()
  lockTable('share', 6) // others may read, and not write
  await until('the table is locked', 5, () =>
    sql("select 1 from pg_locks where mode = 'ShareLock' and granted and relation = 'texts'::regclass"),
  )
  docker('unpause', `${name}-worker`)
  await until('the job has begun', 10, () =>
    sql("select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like 'update%'"),
  )

  const started = Date.now()
  docker('kill', '--signal', 'SIGTERM', `${name}-worker`)
  const code = await exitOf('worker', 40)
  const took = Date.now() - started
  expect(code === 0, `the worker ended with code ${code}.\n${docker('logs', `${name}-worker`)}`)
  expect(sql(`select words from texts where id = '${id}'`) === '5', 'the job that ran was not finished.')
  ok(`SIGTERM during a job: it was finished, exit code 0 after ${took} ms`)
}

/** Process 1 gets no signal that it does not listen to, and `listen()` listens when the app is made. */
async function checkSignalAtBoot() {
  // An address that answers nothing, so the boot waits for Redis.
  start('stuck', ['node', 'dist/worker.js'], { REDIS_URL: 'redis://192.0.2.1:6379' })
  await sleep(3_000)
  const started = Date.now()
  docker('kill', '--signal', 'SIGTERM', `${name}-stuck`)
  const code = await exitOf('stuck', 5)
  expect(
    code === 143,
    `SIGTERM during the boot: exit code ${code}, not 143.\n${docker('logs', `${name}-stuck`)}`,
  )
  ok(`SIGTERM during the boot ends it after ${Date.now() - started} ms`)
}

let failed = false
try {
  spawnSync('docker', ['rm', '-fv', ...containers]) // of a run that was stopped
  spawnSync('docker', ['network', 'rm', name])
  prepare()
  ok('pack hinojs and make a build context')
  docker('build', '--tag', image, context)
  ok('docker build')
  await services()
  await checkMigration()
  start('web', [])
  start('worker', ['node', 'dist/worker.js'])
  await Promise.all([ready('web'), ready('worker')])
  expect((await statusOf(`${addressOf('web')}/health/live`)) === 200, 'GET /health/live is not 200.')
  ok('both probes answer 200, in the server and in the worker')
  checkContents()
  const id = await checkJob()
  await checkWorkerShutdown()
  await checkServerShutdown(id)
  await checkSignalAtBoot()

  const kilobytes = (path) =>
    Number(docker('run', '--rm', '--entrypoint', 'du', image, '-sk', path).split(/\s/)[0])
  const megabytes = (value) => `${(value / 1024).toFixed(0)} MB`
  // From the files and not from `docker images`, whose number is of the compressed layers in some versions.
  const [app, all] = [
    kilobytes('/app'),
    kilobytes('/usr') + kilobytes('/lib') + kilobytes('/opt') + kilobytes('/app'),
  ]
  console.log(
    `check-image: the image has ${megabytes(all)} of files, ${megabytes(app)} of them the app and its packages.`,
  )
} catch (error) {
  failed = true
  console.error(`check-image: ${error.message}`)
} finally {
  cleanUp()
}
process.exitCode = failed ? 1 : 0

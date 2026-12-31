// Checks hinojs on the other runtimes, as docs/runtimes.md describes it. The files of test/runtimes
// run against the packed library, with its compiled JavaScript, as a user gets it:
//   - on Bun, Deno and Node: an app over `app.fetch` and a socket, every entry of the package, the
//     repository layer on `node:sqlite`, and the entries that need a Redis, a PostgreSQL or an S3 server,
//   - the start files that the guide shows: a quiet stream, and SIGTERM during a request,
//   - the handlers of AWS Lambda and Azure Functions, and Lambda's runtime interface emulator.
// Run with `pnpm check:runtimes`. It needs Docker and the network, and takes a few minutes.
// Nothing is installed on the machine: every runtime is an image.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const sources = join(root, 'test/runtimes')
const work = mkdtempSync(join(tmpdir(), 'hino-runtimes-'))
const name = process.env.CHECK_RUNTIMES_NAME ?? 'hino-check-runtimes'
// The first of four ports on 127.0.0.1.
const port = Number(process.env.CHECK_RUNTIMES_PORT ?? 56830)

const NODE = 'node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202'
const BUN = 'oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d'
const DENO =
  'denoland/deno:debian-2.9.10@sha256:1a0ab94dea00a082299e85063c19ffb821ab797f3c5f7539212a866bb1ebe34c'
const LAMBDA =
  'public.ecr.aws/lambda/nodejs:24@sha256:7614fb6a59bdd56e29b23f0fc05cf6a260e5553f7359ca38961e267d8aa01525'
// The same images as in .github/workflows/ci.yml.
const REDIS = 'redis:7-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe'
const POSTGRES = 'postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325'
const RUSTFS = 'rustfs/rustfs:1.1.0@sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620'

/** What the files of test/runtimes import, at the versions of this repository. */
const PACKAGES = [
  '@azure/functions',
  '@braceml/html',
  '@electric-sql/pglite',
  '@fastify/busboy',
  '@hono/aws-lambda',
  '@hono/node-server',
  '@hono/swagger-ui',
  '@modelcontextprotocol/sdk',
  '@opentelemetry/api',
  'aws4fetch',
  'better-auth',
  'brace-auth',
  'bullmq',
  'croner',
  'drizzle-orm',
  'esbuild',
  'graphql',
  'hono',
  'ioredis',
  'nodemailer',
  'pg',
  'ws',
  'zod',
]

const runtimes = {
  bun: { image: BUN, start: (file) => ['bun', `run/${file}.ts`] },
  // What a server needs; the checks write files too.
  deno: {
    image: DENO,
    start: (file, allow = ['-A']) => ['deno', 'run', ...allow, `run/${file}.ts`],
  },
  node: { image: NODE, start: (file) => ['node', `out/${file}.js`] },
}

const containers = ['install', 'run', 'redis', 'postgres', 's3', 'serve', 'lambda'].map(
  (part) => `${name}-${part}`,
)
// What a container writes into the folder belongs to the user who runs the check.
const user = process.getuid ? ['--user', `${process.getuid()}:${process.getgid()}`] : []

function docker(...args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 1 << 26 })
  if (result.error) throw new Error(`docker could not run: ${result.error.message}`)
  if (result.status !== 0)
    throw new Error(`docker ${args.join(' ')} failed.\n${result.stdout}${result.stderr}`)
  return result.stdout.trim()
}

const mounted = (part) => [
  ...['--name', `${name}-${part}`, '--network', name, ...user],
  ...['--env', 'HOME=/tmp', '--env', `REDIS_URL=redis://${name}-redis:6379`],
  ...['--env', `POSTGRES_URL=postgres://postgres:hino@${name}-postgres:5432/postgres`],
  ...['--env', `S3_ENDPOINT=http://${name}-s3:9000`],
  ...['--env', 'S3_ACCESS_KEY_ID=hinotest', '--env', 'S3_SECRET_ACCESS_KEY=hinotest-secret'],
  ...['--volume', `${work}:/work`, '--workdir', '/work'],
]

function cleanUp() {
  spawnSync('docker', ['rm', '-fv', ...containers])
  spawnSync('docker', ['network', 'rm', name])
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}

let failed = false
const ok = (message) => console.log(`ok   ${message}`)
function fail(message) {
  failed = true
  console.log(`FAIL ${message}`)
}

/** A project of a user: the packed hinojs and its peers from the registry, and the files to run. */
async function prepare() {
  const packed = spawnSync(`pnpm pack --pack-destination ${JSON.stringify(work)}`, {
    cwd: root,
    encoding: 'utf8',
    shell: true, // pnpm is a .cmd file on Windows
  })
  if (packed.status !== 0) throw new Error(`pnpm pack failed.\n${packed.stdout}${packed.stderr}`)
  const tarball = readdirSync(work).find((entry) => entry.endsWith('.tgz'))
  cpSync(join(work, tarball), join(work, 'hinojs.tgz'))

  const own = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const dependencies = { hinojs: 'file:hinojs.tgz' }
  for (const each of PACKAGES) dependencies[each] = own.devDependencies[each] ?? own.peerDependencies[each]
  writeFileSync(join(work, 'package.json'), JSON.stringify({ type: 'module', private: true, dependencies }))

  // Bun and Deno run the TypeScript as it is. Deno wants the name of the file that is there.
  const files = readdirSync(sources).filter((file) => file.endsWith('.ts'))
  mkdirSync(join(work, 'run'))
  for (const file of files) {
    const text = readFileSync(join(sources, file), 'utf8')
    writeFileSync(join(work, 'run', file), text.replace(/'(\.\/[a-z-]+)\.js'/g, "'$1.ts'"))
  }
  // Node and Lambda get JavaScript, with the standard decorators compiled away.
  await build({
    entryPoints: files.map((file) => join(sources, file)),
    outdir: join(work, 'out'),
    format: 'esm',
    platform: 'node',
    target: 'node22',
    tsconfigRaw: {},
  })

  docker('run', '--rm', ...mounted('install'), NODE, 'npm', 'install', '--no-audit', '--no-fund')
}

/** Runs a file in a runtime and shows its lines. Each check is a line with `ok` or `FAIL`. */
function runFile(runtime, file) {
  const { image, start } = runtimes[runtime]
  // One that ran out of time is still there, and would keep its name from the next.
  spawnSync('docker', ['rm', '-fv', `${name}-run`])
  const result = spawnSync('docker', ['run', '--rm', ...mounted('run'), image, ...start(file)], {
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    // Deno takes over a minute for `features` on a folder that a Windows host shares.
    timeout: 300_000,
  })
  console.log(`--- ${runtime}: ${file}`)
  const lines = `${result.stdout}`.split('\n').filter((line) => /^(ok|FAIL) /.test(line))
  for (const line of lines) console.log(line)
  if (result.status !== 0 || lines.length === 0) {
    fail(`${runtime}: ${file} ended with ${result.status}.\n${result.stderr?.slice(-3000)}`)
  }
}

const textOf = (url, init) =>
  fetch(url, { signal: AbortSignal.timeout(10_000), ...init }).then(
    async (response) => ({ status: response.status, text: await response.text() }),
    (error) => ({ status: 0, text: error.message }),
  )

async function until(what, check, seconds = 60) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const result = await check()
    if (result) return result
    if (Date.now() > end) throw new Error(`${what}: not after ${seconds} seconds.`)
    await sleep(200)
  }
}

/** Runs `check` against the server of a start file, then removes it. */
async function served(runtime, file, check) {
  const { image, start } = runtimes[runtime]
  const server = `${name}-serve`
  // For Deno only what a server needs, so that the guide can name it.
  const command = start(file, ['--allow-net', '--allow-env', '--allow-read'])
  spawnSync('docker', ['rm', '-fv', server])
  docker('run', '--detach', ...mounted('serve'), '--publish', `127.0.0.1:${port + 1}:3000`, image, ...command)
  try {
    const base = `http://127.0.0.1:${port + 1}`
    await until(`${runtime}: ${file} serves`, async () => (await textOf(`${base}/hello`)).status === 200)
    await check(base, server)
  } finally {
    spawnSync('docker', ['rm', '-fv', server])
  }
}

/** Sends SIGTERM and gives how the server ended, or `undefined` for one that is still there. */
function terminate(server) {
  docker('kill', '--signal', 'SIGTERM', server)
  const waited = spawnSync('docker', ['wait', server], { encoding: 'utf8', timeout: 30_000 })
  const logs = spawnSync('docker', ['logs', server], { encoding: 'utf8' })
  const code = waited.status === 0 ? waited.stdout.trim() : undefined
  return { code, hooks: logs.stdout.includes('shutdown hook ran'), logs: logs.stderr }
}

/**
 * The start files that the guide shows: a stream that is quiet for longer than a server's own time
 * limit comes whole, and SIGTERM ends the process, with a slow request and with one whose client
 * never sends the rest of it.
 */
async function checkServer(runtime, file) {
  const what = `${runtime}: ${file}.ts`
  await served(runtime, file, async (base, server) => {
    const quiet = await textOf(`${base}/quiet`, { signal: AbortSignal.timeout(20_000) })
    if (quiet.text.includes('data: {"n":2}')) ok(`${what}, a stream that is quiet for 12 seconds`)
    else fail(`${what}: the quiet stream was cut: ${quiet.status} ${quiet.text}`)

    const slow = textOf(`${base}/slow`)
    await sleep(200)
    const { code, hooks, logs } = terminate(server)
    const { status } = await slow
    if (status === 200 && code === '0' && hooks)
      ok(`${what}, SIGTERM during a request: answered, exit code 0`)
    else fail(`${what}: status ${status}, exit code ${code}, hooks ${hooks}.\n${logs}`)
  })
  await served(runtime, file, async (base, server) => {
    const half = request(`${base}/bytes`, { method: 'POST', headers: { 'content-length': '10' } })
    half.on('error', () => {}) // the server closes it
    half.write('12345')
    await sleep(500)
    const started = Date.now()
    const { code, hooks, logs } = terminate(server)
    half.destroy()
    const seconds = Math.round((Date.now() - started) / 1000)
    if (code !== undefined && hooks) ok(`${what}, half a body: ends after ${seconds} s, exit code ${code}`)
    else fail(`${what}, half a body: exit code ${code}, hooks ${hooks}.\n${logs}`)
  })
}

/** The handler in Lambda's own image, called through its runtime interface emulator. */
async function checkEmulator() {
  console.log('--- AWS Lambda runtime interface emulator')
  docker(
    ...['run', '--detach', '--name', `${name}-lambda`, '--publish', `127.0.0.1:${port}:8080`],
    ...['--volume', `${work}:/var/task:ro`, LAMBDA, 'out/lambda.handler'],
  )
  const invoke = async (event) => {
    const url = `http://127.0.0.1:${port}/2015-03-31/functions/function/invocations`
    const answer = await textOf(url, { method: 'POST', body: JSON.stringify(event) })
    return answer.status === 200 ? JSON.parse(answer.text) : undefined
  }
  const { shapes } = await import(new URL(`file://${join(work, 'out/events.js').replaceAll('\\', '/')}`))
  for (const [shape, event] of Object.entries(shapes)) {
    const hello = await until(`Lambda answers, ${shape}`, () => invoke(event({ path: '/hello' })))
    const body = Buffer.from([0, 255, 128, 10]).toString('base64')
    const bytes = await invoke(event({ method: 'POST', path: '/bytes', body, base64: true }))
    const refused = await invoke(event({ path: '/secret' }))
    const got = [hello.statusCode, bytes.body === body, refused.statusCode].join()
    if (got === '200,true,403') ok(`emulator, ${shape}: a route, a binary body, a guard`)
    else fail(`emulator, ${shape}: ${got}`)
  }
}

try {
  spawnSync('docker', ['rm', '-fv', ...containers]) // of a run that was stopped
  spawnSync('docker', ['network', 'rm', name])
  docker('network', 'create', name)
  await prepare()
  ok('pack hinojs and install it with its peers')
  docker('run', '--detach', '--name', `${name}-redis`, '--network', name, REDIS)
  const part = (service) => ['run', '--detach', '--name', `${name}-${service}`, '--network', name]
  docker(...part('postgres'), '--env', 'POSTGRES_PASSWORD=hino', POSTGRES)
  docker(
    ...part('s3'),
    ...['--env', 'RUSTFS_ACCESS_KEY=hinotest', '--env', 'RUSTFS_SECRET_KEY=hinotest-secret'],
    RUSTFS,
  )
  // Over TCP: the first start of the image answers on its socket before it is ready.
  const ready = ['exec', `${name}-postgres`, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']
  // A new cluster takes minutes on a busy disk.
  await until('PostgreSQL is ready', () => spawnSync('docker', ready).status === 0, 300)

  for (const runtime of Object.keys(runtimes)) {
    for (const file of ['smoke', 'features', 'sqlite', 'redis', 'services']) runFile(runtime, file)
  }
  runFile('node', 'cloud')

  console.log('--- servers')
  await checkServer('bun', 'bun')
  await checkServer('deno', 'deno')
  for (const runtime of Object.keys(runtimes)) await checkServer(runtime, 'listen')

  await checkEmulator()
} catch (error) {
  failed = true
  console.error(`check-runtimes: ${error.message}`)
} finally {
  cleanUp()
}
console.log(failed ? 'check-runtimes: failed.' : 'check-runtimes: all passed.')
process.exitCode = failed ? 1 : 0

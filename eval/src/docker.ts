// The container of an attempt: the only place where a model's answer runs.
import { type ChildProcess, execFile, spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { transformSync } from 'esbuild'
import type { Frame } from './guest.js'
import { drive, type Start } from './hidden.js'
import { REPO } from './task.js'

/** How much an app may print, and send, before it is stopped. */
const MAX_OUTPUT = 32 * 1024 * 1024
const MAX_LOG = 4 * 1024 * 1024

/** What `docker` gets of this process's environment: never the key of the API. */
const environment = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name)))

export const dockerRuns = () =>
  spawnSync('docker', ['version', '--format', '{{.Server.Os}}'], { encoding: 'utf8' }).stdout?.trim() ===
  'linux'

function filesUnder(folder: string): string[] {
  return readdirSync(join(REPO, folder), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

/** The image's name, which changes with everything that goes into it. */
export function imageName(): string {
  const hash = createHash('sha256')
  const files = [
    ...filesUnder('src'),
    ...filesUnder('eval/image'),
    ...['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'tsconfig.build.json'].map((file) =>
      join(REPO, file),
    ),
    ...['guest.ts', 'guest-main.ts', 'docker.ts'].map((file) => join(REPO, 'eval/src', file)),
  ]
  for (const file of files) hash.update(file.slice(REPO.length)).update(readFileSync(file))
  return `hino-eval:${hash.digest('hex').slice(0, 16)}`
}

/** Builds the image when there is none for this state of the repository. */
export function ensureImage(print: (line: string) => void): string {
  const image = imageName()
  if (spawnSync('docker', ['image', 'inspect', image], { stdio: 'ignore' }).status === 0) return image
  print(`building ${image}: the packed package, with the versions of the lockfile`)
  const context = join(REPO, '.tmp/eval-image')
  rmSync(context, { recursive: true, force: true })
  mkdirSync(join(context, 'repo/packages/create-hinojs'), { recursive: true })
  mkdirSync(join(context, 'app'))
  const { packageManager = '' } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'))
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'packages/create-hinojs/package.json',
  ]) {
    cpSync(join(REPO, file), join(context, 'repo', file))
  }
  // pnpm is a .cmd file on Windows, which only a shell runs.
  const packed = spawnSync(`pnpm pack --out "${join(context, 'hinojs.tgz')}"`, {
    cwd: REPO,
    shell: true,
    encoding: 'utf8',
  })
  if (packed.status !== 0) throw new Error(`pnpm pack failed:\n${packed.stdout}${packed.stderr}`)
  cpSync(join(REPO, 'eval/image/Dockerfile'), join(context, 'Dockerfile'))
  cpSync(join(REPO, 'eval/image/tsconfig.json'), join(context, 'app/tsconfig.json'))
  writeFileSync(
    join(context, 'app/package.json'),
    '{ "name": "answer", "private": true, "type": "module" }\n',
  )
  for (const name of ['guest', 'guest-main']) {
    const source = readFileSync(join(REPO, `eval/src/${name}.ts`), 'utf8')
    const { code } = transformSync(source, { loader: 'ts', target: 'es2022' })
    writeFileSync(join(context, `app/${name}.js`), code)
  }
  const pnpm =
    /^pnpm@([\d.]+)/.exec(packageManager)?.[1] ??
    spawnSync('pnpm --version', { shell: true, encoding: 'utf8' }).stdout.trim()
  const built = spawnSync('docker', ['build', '--build-arg', `PNPM=${pnpm}`, '--tag', image, context], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: environment(),
  })
  rmSync(context, { recursive: true, force: true })
  if (built.status !== 0) throw new Error(`docker build failed:\n${built.stderr.slice(-4000)}`)
  return image
}

export interface Limits {
  memory: string
  cpus: string
  pids: number
  /** Seconds that the container lives, whatever happens in it. */
  seconds: number
}
export const LIMITS: Limits = { memory: '2g', cpus: '2', pids: 128, seconds: 180 }

/** One attempt's container. It holds the answer, read-only, and none of the hidden tests. */
export class Container {
  readonly name = `hino-eval-${randomUUID()}`
  private children = new Set<ChildProcess>()

  constructor(
    private image: string,
    /** The folder with `app.ts`. It is the only thing of the host that the container sees. */
    private folder: string,
    private limits: Limits = LIMITS,
  ) {}

  /** The arguments of `docker run`, which are the isolation. */
  arguments(): string[] {
    const { memory, cpus, pids, seconds } = this.limits
    return [
      ...['run', '--detach', '--rm', '--init', '--name', this.name, '--pull', 'never'],
      ...['--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges'],
      ...['--user', '10001:10001', '--memory', memory, '--memory-swap', memory, '--cpus', cpus],
      ...['--pids-limit', String(pids), '--ipc', 'none', '--log-driver', 'none'],
      ...['--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=64m'],
      ...['--tmpfs', '/app/out:rw,noexec,nosuid,nodev,size=16m,uid=10001,gid=10001'],
      ...['--mount', `type=bind,source=${this.folder},target=/app/answer,readonly`],
      // Docker's own configuration may add a proxy of the host to every container.
      ...['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy'].flatMap(
        (name) => ['--env', `${name}=`],
      ),
      ...[this.image, 'sleep', String(seconds)],
    ]
  }

  async start(): Promise<void> {
    const { code, output } = await this.docker(this.arguments(), 180_000)
    if (code !== 0) {
      // Made and not started, when Docker took too long: `--rm` does not remove that one.
      await this.docker(['rm', '--force', this.name], 60_000)
      throw new Error(`the container did not start: ${output.trim() || 'Docker did not answer in time'}`)
    }
  }

  private docker(args: string[], timeout: number): Promise<{ code: number | null; output: string }> {
    return new Promise((resolve) => {
      execFile(
        'docker',
        args,
        { timeout, maxBuffer: MAX_LOG, env: environment() },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === 'number' ? error.code : null) : 0
          resolve({ code, output: `${stdout}${stderr}` })
        },
      )
    })
  }

  /** Runs a command to its end. `code` is `null` when it was stopped. */
  exec(command: string[], timeout: number) {
    return this.docker(['exec', this.name, ...command], timeout)
  }

  /** Starts the answer in a process of its own. */
  readonly launch: Start = async (deps, env) => {
    const variables = Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`])
    const child = spawn(
      'docker',
      ['exec', '--interactive', ...variables, this.name, 'node', 'guest-main.js'],
      {
        env: environment(),
        stdio: 'pipe',
      },
    )
    this.children.add(child)
    let log = ''
    let received = 0
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      if (log.length < MAX_LOG) log += text
    })
    child.stdin.on('error', () => {})
    child.stdout.on('data', (bytes: Buffer) => {
      received += bytes.length
      if (received > MAX_OUTPUT) child.kill('SIGKILL')
    })
    const lines = createInterface({ input: child.stdout })
    const gone = new Promise<string>((resolve) => {
      child.on('error', (error) => resolve(`the program could not be started: ${error.message}`))
      child.on('close', (code) => {
        this.children.delete(child)
        resolve(`the program ended by itself with code ${code}\n${log.slice(-2_000)}`.trim())
      })
    })
    const channel = {
      send: (frame: Frame) => void child.stdin.write(`${JSON.stringify(frame)}\n`),
      receive: (take: (frame: Frame) => void) =>
        void lines.on('line', (line) => {
          let frame: Frame
          try {
            frame = JSON.parse(line)
          } catch {
            return // not of the channel: something that the answer wrote past `process.stdout`
          }
          take(frame)
        }),
    }
    // The guest ends when its input does.
    return drive({ channel, logs: () => log, gone, end: () => child.stdin.end() }, deps)
  }

  async stop(): Promise<void> {
    await this.docker(['kill', this.name], 30_000)
    for (const child of this.children) child.kill('SIGKILL')
  }
}

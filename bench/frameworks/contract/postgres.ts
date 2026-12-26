// PostgreSQL for the contract tests: the server of POSTGRES_URL, or a container that is gone afterwards.
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import pg from 'pg'

const NAME = 'hino-m41-pg'
const PORT = 56801
/** The process that started the container. */
const OWNER = 'hino.bench.owner'

function docker(...args: string[]) {
  const { status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8', timeout: 120_000 })
  return { ok: status === 0, out: stdout?.trim(), problem: stderr?.trim() }
}

export interface Postgres {
  url: string
  remove(): void
}

/** `undefined` when there is neither a server nor Docker. */
export async function findPostgres(): Promise<Postgres | undefined> {
  const given = process.env.POSTGRES_URL
  if (given) return { url: given, remove() {} }
  if (!docker('info', '--format', '{{.ServerVersion}}').ok) return undefined

  removeOrphan()
  // Reachable from this machine only, with its data in memory: nothing here has to last.
  const started = docker(
    ...['run', '--detach', '--name', NAME, '--publish', `127.0.0.1:${PORT}:5432`],
    ...['--label', `${OWNER}=${process.pid}`],
    ...['--env', 'POSTGRES_PASSWORD=postgres', '--env', 'POSTGRES_INITDB_ARGS=--no-sync'],
    ...['--shm-size', '1g', '--tmpfs', '/var/lib/postgresql/data', 'postgres:17-alpine'],
    // It would clean up in the middle of a measurement. reset() does it between two.
    ...['-c', 'autovacuum=off'],
    // The servers of all variants are there at the same time, each with a pool of ten.
    ...['-c', 'max_connections=300'],
  )
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    docker('rm', '--force', '--volumes', NAME)
  }
  if (!started.ok) {
    // A name that is taken belongs to another run, which must keep it. After any other failure, such as a
    // port that is taken, Docker leaves the container that it could not start.
    if (!/name .* is already in use/i.test(started.problem ?? '')) remove()
    throw new Error(`Docker did not start ${NAME}: ${started.problem}`)
  }
  const stop = () => {
    remove()
    process.exit(130)
  }
  // `exit` is also how an error that nobody caught ends.
  process.once('SIGINT', stop).once('SIGTERM', stop).once('exit', remove)
  try {
    const url = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
    await ready(url)
    return { url, remove }
  } catch (error) {
    remove()
    throw error
  }
}

/** A run that was killed cannot remove its container, and nothing would start after it. */
function removeOrphan(): void {
  const { ok, out } = docker('inspect', '--format', `{{index .Config.Labels "${OWNER}"}}`, NAME)
  const owner = Number(out)
  if (!ok || !Number.isInteger(owner) || owner <= 0) return // there is none, or it is not ours
  try {
    process.kill(owner, 0) // only asks whether it is there
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return
    console.log(`Removing ${NAME}, which a run that has died left behind`)
    docker('rm', '--force', '--volumes', NAME)
  }
}

async function ready(url: string): Promise<void> {
  const end = Date.now() + 60_000
  for (;;) {
    const client = new pg.Client(url)
    client.on('error', () => {})
    try {
      // The image starts PostgreSQL twice, and the first one takes no connections over TCP.
      await client.connect()
      await client.query('select 1')
      return
    } catch (error) {
      if (Date.now() > end) throw error
      await wait(200)
    } finally {
      await client.end().catch(() => {})
    }
  }
}

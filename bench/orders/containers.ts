// PostgreSQL and Redis in Docker, for a run that is given no servers. Reachable from this machine only.
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { Redis } from 'ioredis'
import pg from 'pg'

const POSTGRES = { name: 'hino-bench-postgres', image: 'postgres:17-alpine', port: 56511 }
const REDIS = { name: 'hino-bench-redis', image: 'redis:7-alpine', port: 56512 }

/** Where PostgreSQL has its data. */
export type Storage = 'memory' | 'disk'
const LABEL = 'hino-bench.storage'

export interface Servers {
  postgres: string
  redis: string
}

function docker(...args: string[]) {
  const { status, stdout, stderr, error } = spawnSync('docker', args, { encoding: 'utf8' })
  if (error)
    throw new Error(`Docker cannot be run: ${error.message}. Set POSTGRES_URL and REDIS_URL instead.`)
  return { ok: status === 0, out: stdout.trim(), problem: stderr.trim() }
}

/**
 * Uses the containers that `--keep` left, and starts those that are missing. `starting` gets the
 * function that removes the started ones with their data, before the first one is there: a run can be
 * stopped at any moment.
 */
export async function startServers(
  storage: Storage,
  starting: (remove: () => void) => void,
): Promise<Servers> {
  const started: string[] = []
  const remove = () => {
    for (const name of started.splice(0)) docker('rm', '--force', '--volumes', name)
  }
  starting(remove)
  const start = (
    { name, image, port }: typeof POSTGRES,
    inside: number,
    args: string[],
    command: string[] = [],
  ) => {
    const there = docker(
      'inspect',
      '--format',
      `{{.State.Running}} {{index .Config.Labels "${LABEL}"}}`,
      name,
    )
    const [running, kept] = there.out.split(' ')
    if (there.ok && running === 'true') {
      if (kept === storage) return
      throw new Error(`${name} is there with its data in: ${kept}. Remove it: docker rm -f -v ${name}`)
    }
    if (there.ok) throw new Error(`There is a stopped container ${name}. Remove it: docker rm -v ${name}`)
    started.push(name)
    const run = docker(
      'run',
      '--detach',
      '--name',
      name,
      '--label',
      `${LABEL}=${storage}`,
      '--publish',
      `127.0.0.1:${port}:${inside}`,
      ...args,
      image,
      ...command,
    )
    if (!run.ok) {
      throw new Error(`Docker did not start ${name}: ${run.problem}`)
    }
  }
  try {
    // In memory by default: a run then measures the software, and not the disk that Docker has. Only what
    // is used is taken; a million orders need about 2 GB with the log.
    // On a disk the new database is not synced while it is made; from then on it is, as always. Its log may
    // grow, for a million orders fill the usual 1 GB several times, and the seed would wait for checkpoints.
    const memory = storage === 'memory'
    start(
      POSTGRES,
      5432,
      [
        ...['--env', 'POSTGRES_PASSWORD=postgres', '--env', 'POSTGRES_INITDB_ARGS=--no-sync'],
        ...['--shm-size', '1g'],
        ...(memory ? ['--tmpfs', '/var/lib/postgresql/data:rw,size=5g'] : []),
      ],
      memory ? [] : ['-c', 'max_wal_size=8GB', '-c', 'checkpoint_timeout=30min'],
    )
    start(REDIS, 6379, memory ? ['--tmpfs', '/data'] : [])
    const servers = {
      postgres: `postgres://postgres:postgres@127.0.0.1:${POSTGRES.port}/postgres`,
      redis: `redis://127.0.0.1:${REDIS.port}`,
    }
    await ready(servers)
    return servers
  } catch (error) {
    remove()
    throw error
  }
}

async function ready({ postgres, redis }: { postgres: string; redis: string }): Promise<void> {
  const end = Date.now() + 180_000
  for (;;) {
    const client = new pg.Client(postgres)
    client.on('error', () => {})
    const connection = new Redis(redis, { lazyConnect: true, retryStrategy: () => null })
    connection.on('error', () => {})
    try {
      // The image starts PostgreSQL twice, and the first one takes no connections over TCP.
      await client.connect()
      await client.query('select 1')
      await connection.connect()
      await connection.ping()
      return
    } catch (error) {
      if (Date.now() > end) throw error
      await wait(300)
    } finally {
      await client.end().catch(() => {})
      connection.disconnect()
    }
  }
}

// What the scripts in this folder share.
import pg from 'pg'

/** Makes an empty database for one script on the server of POSTGRES_URL. `end` drops it. */
export async function own(name: string): Promise<{ url: string; end: () => Promise<void> }> {
  const server = process.env.POSTGRES_URL
  if (!server) {
    console.error('Set POSTGRES_URL to a PostgreSQL server. The script makes a database of its own there.')
    process.exit(1)
  }
  const admin = async (query: string) => {
    const client = new pg.Client(server)
    await client.connect()
    await client.query(query).finally(() => client.end())
  }
  await admin(`drop database if exists ${name} with (force)`)
  await admin(`create database ${name}`)
  const url = new URL(server)
  url.pathname = `/${name}`
  return { url: url.href, end: () => admin(`drop database if exists ${name} with (force)`) }
}

export const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!
const spread = (values: number[]) => (Math.max(...values) - Math.min(...values)) / 2

/**
 * The CPU time that the backend of this client has used, in microseconds. From Linux, in steps of 10 ms, so
 * PostgreSQL has to run on it, and the user has to be a superuser.
 */
export async function backend(client: pg.Pool | pg.Client): Promise<number> {
  const { rows } = await client.query(`select pg_read_file('/proc/' || pg_backend_pid() || '/stat') as stat`)
  // After the name, which is in brackets and may have spaces, utime and stime are the 12th and 13th.
  const fields = String(rows[0].stat).split(') ').at(-1)!.split(' ')
  return (Number(fields[11]) + Number(fields[12])) * 10_000
}

/** The CPU time of this process for one call, in microseconds: the median of the runs, which alternate. */
export async function compare(
  title: string,
  calls: Record<string, () => PromiseLike<unknown>>,
  options: { runs: number; times: number; per?: number; server?: () => Promise<number> },
): Promise<void> {
  const { runs, times, per = 1, server = async () => 0 } = options
  const found: Record<string, { cpu: number[]; clock: number[]; server: number[] }> = {}
  for (let run = -1; run < runs; run++) {
    for (const [name, call] of Object.entries(calls)) {
      const served = await server()
      const started = performance.now()
      const cpu = process.cpuUsage()
      for (let at = 0; at < times; at++) await call()
      const { user, system } = process.cpuUsage(cpu)
      const clock = (performance.now() - started) * 1000
      // The first run warms up.
      if (run < 0) found[name] = { cpu: [], clock: [], server: [] }
      else {
        found[name]!.cpu.push((user + system) / times / per)
        found[name]!.clock.push(clock / times / per)
        found[name]!.server.push(((await server()) - served) / times / per)
      }
    }
  }
  console.log(`\n${title}`)
  console.table(
    Object.fromEntries(
      Object.entries(found).map(([name, { cpu, clock, server: served }]) => [
        name,
        {
          cpu: +median(cpu).toFixed(1),
          '±': +spread(cpu).toFixed(1),
          clock: +median(clock).toFixed(1),
          ...(options.server && { server: +median(served).toFixed(1), '± ': +spread(served).toFixed(1) }),
        },
      ]),
    ),
  )
}

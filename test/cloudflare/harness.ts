import net from 'node:net'
import { fileURLToPath } from 'node:url'

/** Nothing here has an account, and nothing is told to Cloudflare. Read when wrangler is loaded. */
process.env.WRANGLER_SEND_METRICS = 'false'
process.env.WRANGLER_LOG ??= 'error'

export const root = fileURLToPath(new URL('.', import.meta.url))

const worker = (name: string, port: number) => ({
  config: {
    name,
    main: 'fixture.ts',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    vars: { CASE: name, API_TOKEN: 'a-long-token', LIMITS: 'few', ECHO_PORT: String(port) },
    kv_namespaces: [{ binding: 'NOTES', id: 'notes' }],
    services: [{ binding: 'ITSELF', service: name }],
    ...(name === 'jobs' && {
      triggers: { crons: ['*/5 * * * *', '0 3 * * mon-fri', '0 0 1 * *'] },
      queues: {
        producers: [
          { binding: 'JOBS', queue: 'jobs' },
          { binding: 'FAILED', queue: 'failed-jobs' },
        ],
        consumers: [
          { queue: 'jobs', max_batch_size: 10, max_batch_timeout: 1, max_retries: 7 },
          { queue: 'failed-jobs', max_batch_timeout: 1 },
        ],
      },
    }),
  },
})

/**
 * An answer of a Worker with its body read at once. wrangler wraps the answer that it got in another one, and
 * undici cancels the body when the first is collected as garbage: read later, it "has already been read".
 */
export async function whole(answer: Promise<unknown>): Promise<Response> {
  const response = (await answer) as Response
  return new Response(response.body && (await response.arrayBuffer()), response)
}

/** The Workers of `fixture.ts`, on workerd, and a server for the connections they open. */
export async function startWorkers(names: readonly string[]) {
  const { createTestHarness } = await import('wrangler')
  const echo = net.createServer((socket) => {
    socket.on('data', (data) => socket.write(`echo ${data}`))
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve))
  const { port } = echo.address() as net.AddressInfo
  const server = createTestHarness({ root, workers: names.map((name) => worker(name, port)) })
  await server.listen()
  return {
    server,
    /** What the Workers wrote to their logs, as objects where a line is JSON. */
    logs: (): Array<Record<string, unknown>> =>
      server.getLogs().map(({ level, message }) => {
        try {
          return JSON.parse(message)
        } catch {
          return { level, message }
        }
      }),
    async stop() {
      await server.close()
      echo.close()
    },
  }
}

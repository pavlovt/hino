// Load for a server and what it costs the server. Used by bench/orders, and made for any other
// comparison too: nothing here knows which framework answers.
//
//   const server = await startServer(file, { env })      // file calls `serveProbe(url, stop)`
//   await server.begin()
//   const load = await runLoad({ url: server.url, requests, connections: 64, duration: 10_000 })
//   const cost = await server.read()
import { fork } from 'node:child_process'
import type { LoadOptions, LoadResult } from './generator.js'

export type {
  Latency,
  LoadOptions,
  LoadRequest,
  LoadResult,
  LoadVariant,
  RequestResult,
  Schedule,
} from './generator.js'
export { problemsOf, random } from './generator.js'
export type { Cost } from './probe.js'
export { type MeasuredServer, startServer } from './server.js'

/** This file runs as TypeScript through tsx, or compiled. */
const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'

/** Sends the load from a process of its own, so that it takes no time from the server's. */
export async function runLoad(options: LoadOptions): Promise<LoadResult> {
  const child = fork(new URL(`./child.${extension}`, import.meta.url), {
    stdio: 'inherit',
    execArgv: extension === 'ts' ? ['--import', 'tsx'] : [],
  })
  try {
    return await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', (code) => reject(new Error(`The load generator ended with code ${code}`)))
      child.once('message', ({ result, error }: { result?: LoadResult; error?: string }) =>
        result ? resolve(result) : reject(new Error(error)),
      )
      child.send(options)
    })
  } finally {
    child.kill()
  }
}

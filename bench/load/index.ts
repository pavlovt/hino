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

export interface ReadyLoad {
  go(): Promise<LoadResult>
  /** For a load that is not wanted any more. */
  stop(): void
}

interface Message {
  ready?: true
  result?: LoadResult
  error?: string
}

/**
 * Starts a process and opens the connections, and sends nothing until `go()`. So several of them can start at
 * the same time, and the server's cost has nothing of their start in it.
 */
export async function startLoad(options: LoadOptions): Promise<ReadyLoad> {
  const child = fork(new URL(`./child.${extension}`, import.meta.url), {
    stdio: 'inherit',
    execArgv: extension === 'ts' ? ['--import', 'tsx'] : [],
  })
  const next = () =>
    new Promise<Message>((resolve, reject) => {
      const ended = (code: number | null) => reject(new Error(`The load generator ended with code ${code}`))
      child.once('exit', ended)
      child.once('message', (message: Message) => {
        child.off('exit', ended)
        if (message.error === undefined) resolve(message)
        else reject(new Error(message.error))
      })
    })
  try {
    const ready = next()
    const failed = new Promise<never>((_, reject) => child.on('error', reject))
    failed.catch(() => {})
    child.send(options, () => {})
    await Promise.race([ready, failed])
    return {
      async go() {
        try {
          const answer = next()
          child.send({ go: true }, () => {})
          return (await Promise.race([answer, failed])).result!
        } finally {
          child.kill()
        }
      },
      stop: () => void child.kill(),
    }
  } catch (error) {
    child.kill()
    throw error
  }
}

/** Sends the load from a process of its own, so that it takes no time from the server's. */
export async function runLoad(options: LoadOptions): Promise<LoadResult> {
  return (await startLoad(options)).go()
}

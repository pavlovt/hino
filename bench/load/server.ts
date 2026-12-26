// Starts a server in a process of its own and asks it what it spends.
import { fork } from 'node:child_process'
import type { Cost, ProbeAnswer, ProbeMessage } from './probe.js'

export interface MeasuredServer {
  url: string
  /** From here on the cost is counted. */
  begin(): Promise<void>
  read(): Promise<Cost>
  /** Reads for the last time, and stops the timers of the measurement. */
  end(): Promise<Cost>
  /** The process is gone. */
  readonly ended: boolean
  readonly pid: number
  startProfile(): Promise<void>
  /** A V8 CPU profile, for a `.cpuprofile` file. */
  stopProfile(): Promise<unknown>
  /** What the server's own `answers` have. */
  ask<T>(question: string): Promise<T>
  stop(): Promise<void>
}

const START = 60_000
const STOP = 15_000

export interface StartOptions {
  env?: Record<string, string>
  execArgv?: string[]
  /** Gets what the server writes to its console. Without it that goes to this one's. */
  output?: (text: string) => void
}

/** `file` is a module that starts a server and calls `serveProbe()`. */
export async function startServer(
  file: URL,
  { env = {}, execArgv = [], output }: StartOptions = {},
): Promise<MeasuredServer> {
  // A loader or a flag that the caller has in NODE_OPTIONS would be measured too.
  const { NODE_OPTIONS: _, ...own } = process.env
  const child = fork(file, {
    env: { ...own, NODE_ENV: 'production', ...env },
    execArgv: [...process.execArgv, ...execArgv],
    stdio: output ? ['ignore', 'pipe', 'pipe', 'ipc'] : 'inherit',
  })
  if (output)
    for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', output)
  const exit = new Promise<never>((_, reject) => {
    // For as long as it lives: an `error` that nobody listens to ends this process.
    child.on('error', reject)
    child.once('exit', (code) => reject(new Error(`The server ended with code ${code}`)))
  })
  exit.catch(() => {}) // it may end when nobody asks

  // The answers come in the order of the questions.
  const open: Array<(message: ProbeAnswer) => void> = []
  child.on('message', (message: ProbeAnswer) => open.shift()?.(message))
  const next = () => new Promise<ProbeAnswer>((resolve) => open.push(resolve))
  const within = async <T>(work: Promise<T>, time: number, what: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took more than ${time / 1000} seconds`)), time)
    })
    try {
      return await Promise.race([work, exit, late])
    } finally {
      clearTimeout(timer)
    }
  }
  const ask = async <T>(question: string): Promise<T> => {
    if (!child.connected) throw new Error(`The server is gone, so it cannot be asked for "${question}"`)
    const answer = next()
    // Without a function a failure would be an `error` of the child.
    child.send({ ask: question } satisfies ProbeMessage, () => {})
    const message = await Promise.race([answer, exit])
    if ('failed' in message) throw new Error(message.failed)
    return ('answer' in message ? message.answer : undefined) as T
  }

  try {
    const ready = await within(next(), START, 'The start of the server')
    if (!('url' in ready)) throw new Error('The server did not say where it listens')
    return {
      url: ready.url,
      begin: () => ask('begin'),
      read: () => ask('read'),
      end: () => ask('end'),
      get ended() {
        return !child.connected
      },
      pid: child.pid!,
      startProfile: () => ask('startProfile'),
      stopProfile: () => ask('stopProfile'),
      ask,
      async stop() {
        if (child.exitCode !== null || child.signalCode !== null) return
        if (!child.connected) return void child.kill()
        try {
          await within(ask('stop'), STOP, 'The stop of the server')
        } finally {
          child.kill()
        }
      },
    }
  } catch (error) {
    child.kill()
    throw error
  }
}

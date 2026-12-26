// Starts a server in a process of its own and asks it what it spends.
import { fork } from 'node:child_process'
import type { Cost, ProbeAnswer, ProbeMessage } from './probe.js'

export interface MeasuredServer {
  url: string
  /** From here on the cost is counted. */
  begin(): Promise<void>
  read(): Promise<Cost>
  startProfile(): Promise<void>
  /** A V8 CPU profile, for a `.cpuprofile` file. */
  stopProfile(): Promise<unknown>
  /** What the server's own `answers` have. */
  ask<T>(question: string): Promise<T>
  stop(): Promise<void>
}

const START = 60_000
const STOP = 15_000

/** `file` is a module that starts a server and calls `serveProbe()`. */
export async function startServer(
  file: URL,
  { env = {}, execArgv = [] }: { env?: Record<string, string>; execArgv?: string[] } = {},
): Promise<MeasuredServer> {
  const child = fork(file, {
    env: { ...process.env, NODE_ENV: 'production', ...env },
    execArgv: [...process.execArgv, ...execArgv],
    stdio: 'inherit',
  })
  const exit = new Promise<never>((_, reject) => {
    child.once('error', reject)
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
    const answer = next()
    child.send({ ask: question } satisfies ProbeMessage)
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
      startProfile: () => ask('startProfile'),
      stopProfile: () => ask('stopProfile'),
      ask,
      async stop() {
        if (child.exitCode !== null || child.signalCode !== null) return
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

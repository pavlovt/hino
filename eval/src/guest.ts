// Runs beside the answer: it loads the answer's module, builds its app and does what the host asks
// over a channel of JSON messages. It holds nothing of the hidden tests, which stay on the host.
import type { App } from 'hinojs'
import { connect, SocketRefused, type TestSocket } from 'hinojs/testing'

/** A message in either direction. `t` says what it is; the other fields depend on it. */
export interface Frame {
  t: string
  id?: number
  [field: string]: any
}

export interface Channel {
  send(frame: Frame): void
  /** Called once, with the function that takes what the other side sends. */
  receive(take: (frame: Frame) => void): void
}

/** The answer's module, once it is imported. */
export type Load = () => Promise<Record<string, unknown>>

const say = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause === undefined ? '' : `\ncaused by: ${say(error.cause)}`
  return `${error.name}: ${error.message}${cause}`
}

/** The answer has made something that is an app: `createApp` gives it, and nothing else does. */
const isApp = (value: unknown): value is App =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as App).request === 'function' &&
  'hono' in value

export function serve(load: Load, channel: Channel): void {
  let app: App | undefined
  let answer: Record<string, unknown> = {}
  let calls = 0
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const readers = new Map<number, ReadableStreamDefaultReader<Uint8Array>>()
  const sockets = new Map<number, TestSocket>()

  /** What `build` is given: plain values, and functions that are run by the host. */
  const revive = (value: any): any => {
    if (Array.isArray(value)) return value.map(revive)
    if (typeof value !== 'object' || value === null) return value
    if (typeof value.$fn === 'string') {
      return (...args: unknown[]) =>
        new Promise((resolve, reject) => {
          const id = ++calls
          waiting.set(id, { resolve, reject })
          channel.send({ t: 'call', id, fn: value.$fn, args })
        })
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, revive(item)]))
  }

  async function start(deps: unknown) {
    let kind = 'import'
    try {
      answer = await load()
      kind = 'interface'
      const { build } = answer
      if (typeof build !== 'function') throw new Error('app.ts has no exported function `build`')
      kind = 'boot'
      const built: unknown = await build(revive(deps))
      kind = 'interface'
      if (!isApp(built)) throw new Error('`build` has to return the app that createApp() gives')
      app = built
      channel.send({ t: 'ready' })
    } catch (error) {
      channel.send({ t: 'failed', kind, message: say(error) })
    }
  }

  async function request({ id, path, method, headers, body }: Frame) {
    const init = { method, headers, ...(body === undefined ? {} : { body: Buffer.from(body, 'base64') }) }
    const response = await app!.fetch(new Request(new URL(path, 'http://localhost'), init))
    channel.send({ t: 'head', id, status: response.status, headers: [...response.headers] })
    const reader = response.body?.getReader()
    if (reader) {
      readers.set(id!, reader)
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        channel.send({ t: 'chunk', id, data: Buffer.from(part.value).toString('base64') })
      }
      readers.delete(id!)
    }
    channel.send({ t: 'end', id })
  }

  async function open({ id, path, headers }: Frame) {
    let socket: TestSocket
    try {
      socket = await connect(app!, path, { headers })
    } catch (error) {
      if (!(error instanceof SocketRefused)) throw error
      channel.send({ t: 'done', id, value: { status: error.status } })
      return
    }
    sockets.set(id!, socket)
    channel.send({ t: 'done', id, value: { status: 101 } })
    let ended = false
    void socket.closed.then(() => {
      ended = true
    })
    for (;;) {
      try {
        const { event, data } = await socket.next()
        channel.send({ t: 'said', id, event, data })
      } catch {
        // `next()` also gives up after a second without a message.
        if (ended) break
      }
    }
    channel.send({ t: 'closed', id, ...(await socket.closed) })
  }

  async function run({ id, t, name, argv }: Frame) {
    let value: unknown
    if (t === 'job') {
      const { Scheduler } = await import('hinojs/schedule')
      await app!.get(Scheduler).run(name)
    } else if (t === 'command') {
      const { runCommand } = await import('hinojs/tasks')
      const command = (answer.commands as Record<string, any> | undefined)?.[name]
      if (!command) throw new Error(`app.ts exports no command ${name}`)
      value = await runCommand(app!, command, argv)
    } else {
      await app!.close()
    }
    channel.send({ t: 'done', id, value })
  }

  const work: Record<string, (frame: Frame) => unknown> = {
    start: ({ deps }) => start(deps),
    request,
    open,
    job: run,
    command: run,
    close: run,
    cancel: ({ id }) => readers.get(id!)?.cancel(),
    say: ({ id, event, data }) => sockets.get(id!)?.send(event, data),
    hang: ({ id }) => sockets.get(id!)?.close(),
    return({ id, value, error }) {
      const call = waiting.get(id!)
      waiting.delete(id!)
      if (error === undefined) call?.resolve(value)
      else call?.reject(new Error(error))
    },
  }
  channel.receive(async (frame) => {
    try {
      await work[frame.t]?.(frame)
    } catch (error) {
      channel.send({ t: 'error', id: frame.id, message: say(error) })
    }
  })
}

// The hidden tests' side of an answer: `hidden()` declares the tests of a task, and `App` is the
// running answer as they see it. The tests run here, on the host, and never beside the answer.
import type { Channel, Frame } from './guest.js'

export interface Reply {
  status: number
  headers: Headers
  text: string
  /** The body as JSON, or `undefined` when it is none. */
  body: any
}

export interface Wire {
  send(event: string, data?: unknown): void
  /** The next message, or the next with this event. Rejects after two seconds. */
  next(event?: string): Promise<{ event: string; data: any }>
  /** Every message so far that no `next()` has returned. */
  readonly waiting: readonly { event: string; data: any }[]
  readonly closed: Promise<{ code: number; reason: string }>
  close(): void
}

type Headers_ = Record<string, string>

/** The answer's app, wherever it runs. */
export interface App {
  /** The response as it is, for a stream or a form. */
  fetch(path: string, init?: RequestInit): Promise<Response>
  get(path: string, headers?: Headers_): Promise<Reply>
  send(method: string, path: string, body?: unknown, headers?: Headers_): Promise<Reply>
  /** Opens a WebSocket. Rejects with a `Refused` when the upgrade is refused. */
  connect(path: string, headers?: Headers_): Promise<Wire>
  /** Runs a scheduled job by its name. */
  job(name: string): Promise<void>
  /** Runs one of the answer's exported `commands`. */
  command(name: string, argv?: string[]): Promise<unknown>
  /** What the app has printed. */
  logs(): string
  close(): Promise<void>
}

export class Refused extends Error {
  constructor(readonly status: number) {
    super(`the socket was refused with status ${status}`)
  }
}

/** The app did not start. `kind` is `import`, `interface`, `boot`, or `ended` for a dead process. */
export class StartError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message)
  }
}

export type Deps = Record<string, unknown>
/** `undefined` leaves a variable of the task out. */
export type Env = Record<string, string | undefined>
/** Starts the answer anew, with nothing left of an app before it. */
export type Start = (deps: Deps, env: Record<string, string>) => Promise<App>

export interface Hidden {
  level: 'easy' | 'medium' | 'hard'
  /** What the task is about, for the list of the tasks. */
  feature: string
  /** The guides that have what the task needs. The report says which of them a model did not open. */
  pages: string[]
  /** What `build` gets when a test does not say otherwise. */
  deps?: () => Deps
  env?: Env
  tests: Record<string, (start: (deps?: Deps, env?: Env) => Promise<App>) => Promise<void>>
}
export const hidden = (task: Hidden): Hidden => task

export const known = (env: Env = {}) =>
  Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))

export interface TestResult {
  name: string
  /** `undefined` when the test has passed. */
  failure?: string
}

/** One test. An error, an app that is gone and too much time are all a failure; nothing else passes. */
export async function runTest(
  task: Hidden,
  name: string,
  start: Start,
  timeout: number,
): Promise<TestResult> {
  const apps: App[] = []
  let timer: NodeJS.Timeout | undefined
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`took longer than ${timeout} ms`)), timeout)
    })
    const test = task.tests[name]!(async (deps, env) => {
      const app = await start({ ...task.deps?.(), ...deps }, known({ ...task.env, ...env }))
      apps.push(app)
      return app
    })
    await Promise.race([test, late])
    return { name }
  } catch (error) {
    return { name, failure: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
    // An app that a test closed is closed again without harm; one that hangs is killed by its owner.
    await Promise.race([
      Promise.allSettled(apps.map((app) => app.close())),
      new Promise((resolve) => setTimeout(resolve, 3_000).unref()),
    ])
  }
}

/** Deps as they go over the channel: a function becomes its name. */
function flatten(value: any, path: string, functions: Map<string, (...args: any[]) => unknown>): unknown {
  if (typeof value === 'function') {
    functions.set(path, value)
    return { $fn: path }
  }
  if (Array.isArray(value)) return value.map((item, n) => flatten(item, `${path}.${n}`, functions))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, flatten(item, `${path}.${key}`, functions)]),
  )
}

export interface Link {
  channel: Channel
  logs(): string
  /** Settles when the other side is gone, whatever the reason. */
  gone: Promise<string>
  /** Ends the other side. */
  end(): void
}

/** The host's end of the channel, as an `App`. */
export async function drive(link: Link, deps: Deps): Promise<App> {
  const { channel } = link
  const functions = new Map<string, (...args: any[]) => unknown>()
  const listeners = new Map<number, (frame: Frame) => void>()
  let ids = 0
  let dead: string | undefined
  let started!: (frame: Frame) => void
  const start = new Promise<Frame>((resolve) => {
    started = resolve
  })

  channel.receive((frame) => {
    if (typeof frame !== 'object' || frame === null) return
    if (frame.t === 'ready' || frame.t === 'failed') return started(frame)
    if (frame.t === 'call') {
      const back = (rest: object) => channel.send({ t: 'return', id: frame.id!, ...rest })
      Promise.resolve()
        .then(() => functions.get(frame.fn)!(...(frame.args ?? [])))
        .then(
          (value) => back({ value }),
          (error) => back({ error: String(error?.message ?? error) }),
        )
      return
    }
    listeners.get(frame.id!)?.(frame)
  })
  void link.gone.then((why) => {
    dead = why
    started({ t: 'failed', kind: 'ended', message: why })
    for (const listener of [...listeners.values()]) listener({ t: 'error', message: why })
  })

  /** Sends a frame and gives every answer to it to `take`. */
  const ask = (frame: Frame, take: (frame: Frame) => void) => {
    const id = ++ids
    listeners.set(id, take)
    if (dead !== undefined) take({ t: 'error', message: dead })
    else channel.send({ ...frame, id })
    return id
  }
  const once = (frame: Frame) =>
    new Promise<any>((resolve, reject) => {
      const id = ask(frame, (answer) => {
        listeners.delete(id)
        if (answer.t === 'done') resolve(answer.value)
        else reject(new Error(String(answer.message)))
      })
    })

  channel.send({ t: 'start', deps: flatten(deps, 'deps', functions) })
  const first = await start
  if (first.t === 'failed') {
    link.end()
    throw new StartError(String(first.kind), String(first.message))
  }

  const app: App = {
    async fetch(path, init = {}) {
      const request = new Request(new URL(path, 'http://localhost'), init)
      const bytes = Buffer.from(await request.arrayBuffer())
      return new Promise<Response>((resolve, reject) => {
        let body: ReadableStreamDefaultController<Uint8Array> | undefined
        const id = ask(
          {
            t: 'request',
            path,
            method: request.method,
            headers: Object.fromEntries(request.headers),
            ...(bytes.length ? { body: bytes.toString('base64') } : {}),
          },
          (frame) => {
            if (frame.t === 'head') {
              const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                  body = controller
                },
                cancel() {
                  body = undefined
                  channel.send({ t: 'cancel', id })
                },
              })
              const empty = [204, 205, 304].includes(frame.status)
              resolve(new Response(empty ? null : stream, { status: frame.status, headers: frame.headers }))
            } else if (frame.t === 'chunk') body?.enqueue(Buffer.from(frame.data, 'base64'))
            else if (frame.t === 'end') {
              listeners.delete(id)
              body?.close()
              body = undefined
            } else {
              listeners.delete(id)
              const error = new Error(String(frame.message))
              body?.error(error)
              body = undefined
              reject(error)
            }
          },
        )
      })
    },
    get: (path, headers) => app.send('GET', path, undefined, headers),
    async send(method, path, body, headers = {}) {
      const response = await app.fetch(path, {
        method,
        headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      })
      const text = await response.text()
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch {}
      return { status: response.status, headers: response.headers, text, body: json }
    },
    async connect(path, headers = {}) {
      const waiting: { event: string; data: any }[] = []
      const wake = new Set<() => void>()
      let close!: (end: { code: number; reason: string }) => void
      const closed = new Promise<{ code: number; reason: string }>((resolve) => {
        close = resolve
      })
      const id = await new Promise<number>((resolve, reject) => {
        const id = ask({ t: 'open', path, headers }, (frame) => {
          if (frame.t === 'done') {
            if (frame.value?.status === 101) resolve(id)
            else reject(new Refused(Number(frame.value?.status)))
          } else if (frame.t === 'said') {
            waiting.push({ event: frame.event, data: frame.data })
            for (const look of [...wake]) look()
          } else if (frame.t === 'closed') close({ code: frame.code, reason: frame.reason })
          else {
            reject(new Error(String(frame.message)))
            close({ code: 1006, reason: String(frame.message) })
          }
        })
      })
      return {
        waiting,
        closed,
        send: (event, data) => channel.send({ t: 'say', id, event, data }),
        close: () => channel.send({ t: 'hang', id }),
        next: (event) =>
          new Promise((resolve, reject) => {
            const look = () => {
              const at = waiting.findIndex((message) => event === undefined || message.event === event)
              if (at < 0) return
              wake.delete(look)
              clearTimeout(timer)
              resolve(waiting.splice(at, 1)[0]!)
            }
            const timer = setTimeout(() => {
              wake.delete(look)
              reject(new Error(`no message ${event ?? ''} came; waiting: ${JSON.stringify(waiting)}`))
            }, 2_000)
            wake.add(look)
            look()
          }),
      }
    },
    job: (name) => once({ t: 'job', name }),
    command: (name, argv = []) => once({ t: 'command', name, argv }),
    logs: link.logs,
    async close() {
      if (dead === undefined) await once({ t: 'close' }).finally(link.end)
    },
  }
  return app
}

/** Tries until `check` does not throw, for work that a queue or a listener does after the answer. */
export async function eventually(check: () => unknown, within = 4_000): Promise<void> {
  const end = Date.now() + within
  for (;;) {
    try {
      await check()
      return
    } catch (error) {
      if (Date.now() > end) throw error
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
  }
}
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** The header of a caller, as the prompts name it: `Bearer ana`. */
export const as = (token: string) => ({ authorization: `Bearer ${token}` })

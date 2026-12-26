import type { App, OnApplicationShutdown, Plugin } from './app.js'

/** @internal What a platform that calls an app with events, and not only with requests, does for its plugins. */
export interface Platform {
  /** Throws for a schedule that the platform would not keep. */
  checkCron(job: string, expression: string, timezone: string | undefined): void
  /** One spelling for the same expression, to find the jobs of an event. */
  normalCron(expression: string): string
  /** Set by `schedule()` when the app has jobs. */
  scheduled?: (expression: string, scheduledFor: Date) => Promise<void>
  /** Set by `queues()` when the app has consumers. What it returns is the platform's answer, if it wants one. */
  queue?: (batch: unknown) => Promise<unknown>
  /**
   * `'here'` in an app that the platform keeps for the sockets of all, once and for as long as one is open:
   * what it has in memory is shared by them, and the events of the platform go to the other apps. In those,
   * the way to it. Not set when the sockets have no such place.
   */
  readonly sockets?: 'here' | SocketsElsewhere
}

/** @internal What is asked of the sockets from an app that has none itself. */
export interface SocketsElsewhere {
  /** Sends a frame to the sockets of a route, those in a room or with `null` all, but not to the ids in `except`. */
  send(route: string, room: string | null, except: readonly string[], frame: string): Promise<void>
  disconnect(caller: string): Promise<void>
}

/** What a store is called there that all instances share. One place, for the messages of the plugins. */
const SHARED_STORE = 'one of durableStores(env.HINO), from hinojs/cloudflare, or your own'

/** The `onApplicationShutdown` of Hino's own classes that nobody misses there. */
const NOT_MISSED = new WeakSet<Function>()

/** @internal For a class of Hino: that its `onApplicationShutdown` is not called on demand needs no warning. */
export function needsNoClosing(cls: { prototype: OnApplicationShutdown }): void {
  NOT_MISSED.add(cls.prototype.onApplicationShutdown)
}

/** @internal What an app with `serve: 'on-demand'` does in the place of the plugins' `start`. */
export async function startOnDemand(app: App, plugins: readonly Plugin[]): Promise<void> {
  const left: string[] = []
  for (const plugin of plugins) {
    if (plugin.startOnDemand) await plugin.startOnDemand(app)
    else if (plugin.start) left.push(plugin.name)
  }
  if (left.length > 0) {
    app.logger.warn(
      `This app runs only while the platform calls it, so the \`start\` of these plugins was not called: ` +
        `${left.join(', ')}. What they do by themselves, in timers and consumers, does not happen.`,
    )
  }
  const closers = new Set<string>()
  for (const instance of app.instances()) {
    const hook = (instance as Partial<OnApplicationShutdown>).onApplicationShutdown
    if (instance === app || typeof hook !== 'function' || NOT_MISSED.has(hook)) continue
    closers.add((instance as object).constructor?.name || 'anonymous')
  }
  if (closers.size > 0) {
    app.logger.warn(
      `This app is never closed, so onApplicationShutdown() is not called: ${[...closers].join(', ')}. ` +
        'A connection that is opened for a request belongs in a request-scoped provider, which closes it in ' +
        'onRequestEnd().',
    )
  }
}

/** @internal The error of a plugin that cannot do what the app asks of it there. */
export function needsProcess(what: string, instead: string): Error {
  return new Error(
    `hino: this app runs only while the platform calls it, and has ${what}, for which a process has to ` +
      `stay. ${instead}`,
  )
}

/** @internal What is to say of a store in memory there. `option` is the plugin's, such as `locks({ store })`. */
export function memoryOnDemand(what: string, option: string): string {
  return (
    `${what} in memory, and this app runs in many instances that come and go, each with a memory of its ` +
    `own: that protects nothing. Pass ${option} with a store that they share: ${SHARED_STORE}.`
  )
}

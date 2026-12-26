// Runs one of OUR solutions in this process, over the same channel as the container. Never a
// model's answer: this has no isolation at all.
import type { Frame } from './guest.js'
import { serve } from './guest.js'
import { drive, type Start } from './hidden.js'

/** The logs of the apps that are open. The console belongs to them while there is one. */
const logs = new Set<{ text: string }>()
const kept = { log: console.log, error: console.error, warn: console.warn, info: console.info }
function print(...parts: unknown[]) {
  const line = parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')
  for (const log of logs) log.text += `${line}\n`
}

export function localStart(load: () => Promise<Record<string, unknown>>): Start {
  return async (deps, env) => {
    const log = { text: '' }
    if (logs.size === 0)
      Object.assign(kept, { log: console.log, error: console.error, warn: console.warn, info: console.info })
    logs.add(log)
    Object.assign(console, { log: print, error: print, warn: print, info: print })

    // As JSON, like the real channel, so that a Date or a class does not get through here alone.
    const pipe = () => {
      let take: ((frame: Frame) => void) | undefined
      return {
        send: (frame: Frame) => {
          const text = JSON.stringify(frame)
          queueMicrotask(() => take?.(JSON.parse(text)))
        },
        receive: (next: (frame: Frame) => void) => {
          take = next
        },
      }
    }
    const down = pipe()
    const up = pipe()
    serve(load, { send: up.send, receive: down.receive })
    let ended!: (why: string) => void
    const gone = new Promise<string>((resolve) => {
      ended = resolve
    })
    const end = () => {
      logs.delete(log)
      if (logs.size === 0) Object.assign(console, kept)
      ended('the app is closed')
    }
    // The solutions read the environment while they start, so it is there no longer than that.
    const before = Object.keys(env).map((key) => [key, process.env[key]] as const)
    Object.assign(process.env, env)
    try {
      const channel = { send: down.send, receive: up.receive }
      return await drive({ channel, logs: () => log.text, gone, end }, deps)
    } finally {
      for (const [key, value] of before) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }
}

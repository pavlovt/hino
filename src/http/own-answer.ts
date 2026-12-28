import { AsyncLocalStorage } from 'node:async_hooks'
import { Context } from 'hono'

/** The request whose handler is running here, as opposed to the middleware outside of it. */
const inside = new AsyncLocalStorage<Context>()

const BUILDERS = ['body', 'html', 'json', 'newResponse', 'text'] as const
const SETTERS = ['header', 'status'] as const

/**
 * Runs `next`, the validation and the handler, and returns what they answered, an error as it
 * was rendered. That is `c.res`, unless middleware outside has answered the client before: a
 * timeout, whose `504` is sent while the handler goes on.
 *
 * Hono has one place for the answer of a request, and starts each response with the headers of
 * the one that is there. So a handler that ends after a `504` would get the headers of that,
 * and of what was done to it, such as its `content-encoding`. From the early answer on, `c` is
 * therefore two things: for the code outside it stays what it is, and the handler has a place of
 * its own. What the handler sets before that goes to both. Without an early answer nothing is
 * different from Hono, and only a route whose answer is kept comes through here.
 */
export async function ownAnswer(c: Context, next: () => Promise<void>): Promise<Response> {
  const own = new Context(c.req.raw)
  // Hono gives a returned `Response` the headers of `c.header()` once there is a `c.res`.
  void own.res
  const hono = Object.getPrototypeOf(c) as object
  // `i18n()` may have a property of its own there, which marks each answer.
  const before = Object.getOwnPropertyDescriptor(c, 'res')
  const real = <K extends keyof Context>(name: K): Context[K] =>
    name === 'res' && before?.get ? before.get.call(c) : Reflect.get(hono, name, c)
  let { finalized } = c
  let early = finalized
  let answer: Response | undefined
  const isInside = () => inside.getStore() === c
  // What the handler left running after its answer sees `c` as Hono has it.
  let running = true
  const apart = () => running && early && isInside()

  const put = (name: string, get: () => unknown, set?: (value: never) => void) =>
    Object.defineProperty(c, name, { configurable: true, get, ...(set && { set }) })
  for (const name of BUILDERS) put(name, () => (apart() ? own[name] : real(name)))
  for (const name of SETTERS) {
    put(name, () => (...args: [never]) => {
      if (isInside()) own[name](...args)
      if (!apart()) real(name)(...args)
    })
  }
  put(
    'finalized',
    () => (apart() ? own.finalized : finalized),
    (value) => {
      finalized = value
    },
  )
  put(
    'res',
    () => (apart() ? own.res : real('res')),
    (response) => {
      if (apart()) {
        own.res = response
        return
      }
      if (before?.set) before.set.call(c, response)
      else Reflect.set(hono, 'res', response, c)
      // Taken away for another one to follow. Hono would make a response of the prepared headers for
      // whoever reads it now, and give those to the next: an error would get the `cache-control` back.
      if (isInside()) answer = response === undefined ? undefined : real('res')
      else early = true
    },
  )
  try {
    await inside.run(c, next)
  } finally {
    running = false
  }
  return answer ?? own.res
}

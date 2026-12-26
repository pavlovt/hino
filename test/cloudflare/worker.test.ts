// What `createWorker()` does that needs no workerd. The rest is in workerd.workers.ts.
import type { Context } from 'hono'
import { timeout } from 'hono/timeout'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { background, holdBackground, keepBackground } from '../../src/background.js'
import { cache, memoryStore as cacheInMemory } from '../../src/cache/index.js'
import { Bindings, createWorker, type WorkerContext } from '../../src/cloudflare/index.js'
import { defineDatabase } from '../../src/drizzle/index.js'
import { Idempotent, idempotency, memoryStore } from '../../src/idempotency/index.js'
import {
  App,
  type AppOptions,
  Controller,
  createApp,
  createToken,
  Get,
  Injectable,
  type Input,
  inject,
  Post,
  Scope,
} from '../../src/index.js'
import { locks } from '../../src/lock/index.js'
import { createTestApp } from '../../src/testing/index.js'

@Controller()
class Home {
  private env = inject(Bindings) as unknown as { NAME: string }
  @Get()
  index() {
    return { name: this.env.NAME }
  }
}

let release = () => {}
const released = () => new Promise<void>((resolve) => (release = resolve))

@Controller('slow')
class Slow {
  @Get()
  async wait() {
    await released()
    return {}
  }
}

@Controller('payments')
class Payments {
  @Post()
  @Idempotent()
  async pay() {
    await released()
    return {}
  }
}

/** Whether the promise has settled by now. */
const isOver = (work: Promise<unknown>) =>
  Promise.race([work.then(() => true), new Promise((resolve) => setTimeout(resolve, 20, false))])

const env = { NAME: 'worker' } as unknown as Cloudflare.Env
const context = () => {
  const waited: Promise<unknown>[] = []
  return { waited, waitUntil: (work) => void waited.push(work) } satisfies WorkerContext & {
    waited: Promise<unknown>[]
  }
}
const ask = () => new Request('http://app.test/')

afterEach(() => keepBackground(() => {}))

describe('createWorker()', () => {
  it('makes no app before the first request', async () => {
    const options = vi.fn(() => ({ controllers: [Home], logger: false as const }))
    const worker = createWorker(options)
    expect(options).not.toHaveBeenCalled()
    for (let i = 0; i < 2; i++) {
      const response = await worker.fetch(ask(), env, context())
      expect(await response.json()).toEqual({ name: 'worker' })
    }
    expect(options).toHaveBeenCalledTimes(1)
    expect(options).toHaveBeenCalledWith(env)
  })

  it('has waitUntil wait for the boot and for the answer, and never with a rejection', async () => {
    const worker = createWorker(() => Promise.reject(new Error('no options')))
    const ctx = context()
    await expect(worker.fetch(ask(), env, ctx)).rejects.toThrow('no options')
    expect(ctx.waited).toHaveLength(1)
    await expect(Promise.all(ctx.waited)).resolves.toBeDefined()
  })

  it('has waitUntil wait for a handler, whose client may leave', async () => {
    const worker = createWorker({ controllers: [Home, Slow], logger: false })
    await worker.fetch(ask(), env, context())
    const ctx = context()
    const answer = worker.fetch(new Request('http://app.test/slow'), env, ctx)
    await vi.waitFor(() => expect(ctx.waited).toHaveLength(1))
    expect(await isOver(ctx.waited[0]!)).toBe(false)
    release()
    expect((await answer).status).toBe(200)
    expect(await isOver(ctx.waited[0]!)).toBe(true)
  })

  it('has waitUntil wait for an @Idempotent() request that was answered before its end', async () => {
    const worker = createWorker({
      controllers: [Payments],
      logger: false,
      middleware: [timeout(300)],
      plugins: [idempotency({ caller: () => 'one', store: memoryStore() })],
    })
    await worker.fetch(ask(), env, context())
    const ctx = context()
    const request = new Request('http://app.test/payments', {
      method: 'POST',
      headers: { 'idempotency-key': 'one' },
    })
    expect((await worker.fetch(request, env, ctx)).status).toBe(504)
    expect(ctx.waited).toHaveLength(2)
    const over = await Promise.all(ctx.waited.map(isOver))
    expect(over.sort()).toEqual([false, true])
    release()
    await Promise.all(ctx.waited)
  })

  it('refuses a Hono instance that a second boot would get again', () => {
    expect(() => createWorker({ hono: {} as never })).toThrow('Give a function')
  })

  describe('when the request that boots is ended by Cloudflare', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('boots again for one that waited long enough', async () => {
      let boots = 0
      const worker = createWorker(() =>
        ++boots === 1 ? new Promise<never>(() => {}) : { controllers: [Home], logger: false },
      )
      void worker.fetch(ask(), env, context())
      const second = worker.fetch(ask(), env, context())
      const third = worker.fetch(ask(), env, context())
      await vi.advanceTimersByTimeAsync(29_000)
      expect(boots).toBe(1)
      await vi.advanceTimersByTimeAsync(1_000)
      expect((await second).status).toBe(200)
      expect((await third).status).toBe(200)
      expect(boots).toBe(2)
    })

    it('closes an app that comes late, and answers with the one there is', async () => {
      const closed: number[] = []
      let boots = 0
      let finish = () => {}
      const worker = createWorker(async () => {
        const boot = ++boots
        if (boot === 1) await new Promise<void>((resolve) => (finish = resolve))
        return {
          logger: false,
          controllers: [Home],
          providers: [{ provide: Bindings, useValue: { NAME: `app ${boot}` } as never }],
          plugins: [{ name: 'closes', stop: () => void closed.push(boot) }],
        }
      })
      const first = worker.fetch(ask(), env, context())
      const second = worker.fetch(ask(), env, context())
      await vi.advanceTimersByTimeAsync(30_000)
      expect(await (await second).json()).toEqual({ name: 'app 2' })
      finish()
      expect(await (await first).json()).toEqual({ name: 'app 2' })
      expect(closed).toEqual([1])
      expect(boots).toBe(2)
    })
  })
})

describe('Bindings', () => {
  it('says how a test provides them', async () => {
    const options = { controllers: [Home], logger: false as const }
    await expect(createApp(options)).rejects.toThrow('provide: Bindings')
    const app = await createTestApp({ ...options, providers: [{ provide: Bindings, useValue: env }] })
    expect(await (await app.request('/')).json()).toEqual({ name: 'worker' })
    await app.close()
  })
})

describe("createApp({ serve: 'on-demand' })", () => {
  it('serves, calls startOnDemand in the place of start, and closes when that throws', async () => {
    const calls: string[] = []
    const plugin = {
      name: 'both',
      start: () => void calls.push('start'),
      startOnDemand: () => void calls.push('startOnDemand'),
      stop: () => void calls.push('stop'),
    }
    const app = await createApp({ serve: 'on-demand', logger: false, plugins: [plugin] })
    expect(app.serving).toBe(true)
    expect(calls).toEqual(['startOnDemand'])
    const refusing = {
      ...plugin,
      startOnDemand() {
        throw new Error('needs a process')
      },
    }
    await expect(createApp({ serve: 'on-demand', logger: false, plugins: [refusing] })).rejects.toThrow(
      'needs a process',
    )
    expect(calls).toEqual(['startOnDemand', 'stop'])
  })

  it('warns of a cache in memory, unless it is asked for', async () => {
    const warnings = async (options: AppOptions) => {
      const warn = vi.fn()
      const logger = { debug() {}, info() {}, warn, error() {} }
      await createApp({ logger, ...options })
      return warn.mock.calls.map(([message]) => message)
    }
    expect(await warnings({ serve: 'on-demand', plugins: [cache()] })).toEqual([
      expect.stringMatching(/ends by its `ttl` alone.*durableStores\(env\.HINO\)\.cache/),
    ])
    const asked = cache({ store: cacheInMemory() })
    expect(await warnings({ serve: 'on-demand', plugins: [asked] })).toEqual([])
    expect(await warnings({ plugins: [cache()] })).toEqual([])
  })

  it.each([
    ['locks()', { plugins: [locks()] }],
    ['idempotency()', { controllers: [Payments], plugins: [idempotency({ caller: () => 'one' })] }],
  ])('refuses %s in memory, unless it is asked for', async (name, options) => {
    await expect(createApp({ serve: 'on-demand', logger: false, ...options })).rejects.toThrow(name)
  })

  it('does not miss the closing of the classes of Hino, and says so of others', async () => {
    const warn = vi.fn()
    const logger = { debug() {}, info() {}, warn, error() {} }
    @Injectable()
    class Pool {
      onApplicationShutdown() {}
    }
    const { Database } = defineDatabase({} as never, () => ({}) as never)
    const providers = [Database, Pool]
    await createApp({ serve: 'on-demand', logger, providers })
    const said = warn.mock.calls.map(([message]) => String(message))
    expect(said).toEqual([expect.stringContaining('is not called: Pool.')])
  })
})

describe('a provider that has every property, as a service binding has', () => {
  it('gets no lifecycle hook, neither for the app nor for a request', async () => {
    const called: string[] = []
    const Remote = createToken<object>('Remote')
    const OfRequest = createToken<object>('OfRequest')
    const remote = new Proxy(
      {},
      {
        has: () => true,
        get: (_target, name) => (name === 'then' ? undefined : () => void called.push(String(name))),
      },
    )
    @Injectable()
    class Caller {
      remote = inject(Remote)
    }
    @Controller()
    class Asks {
      private app = inject(App)
      @Get()
      index(_input: Input, c: Context) {
        return { same: this.app.resolve(OfRequest, c) === remote }
      }
    }
    const app = await createApp({
      logger: false,
      controllers: [Asks],
      providers: [
        Caller,
        { provide: Remote, useFactory: () => remote },
        { provide: OfRequest, useFactory: () => remote, scope: Scope.REQUEST },
      ],
    })
    expect(app.get(Caller).remote).toBe(remote)
    expect(await (await app.request('/')).json()).toEqual({ same: true })
    await app.health()
    await app.close()
    expect(called).toEqual([])
  })
})

describe('background()', () => {
  it('gives the platform work that never rejects, and the caller its own', async () => {
    const kept: Promise<unknown>[] = []
    keepBackground((work) => void kept.push(work))
    const failing = Promise.reject(new Error('failed'))
    expect(background(failing)).toBe(failing)
    await expect(failing).rejects.toThrow('failed')
    const end = holdBackground()!
    end()
    await expect(Promise.all(kept)).resolves.toHaveLength(2)
  })
})

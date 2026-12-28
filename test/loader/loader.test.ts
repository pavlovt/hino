import { type Context, Hono } from 'hono'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { renewRequest } from '../../src/http/request-scope.js'
import {
  App,
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  type OnRequestEnd,
  Scope,
} from '../../src/index.js'
import { Loader } from '../../src/loader/index.js'

/** What `load()` of the loader below was called with, in order, and what it does with the keys. */
let calls: Array<readonly number[]> = []
let answer: (ids: readonly number[]) => Promise<ReadonlyMap<number, string | Error>>
const names = async (ids: readonly number[]) => new Map(ids.map((id) => [id, `name ${id}`] as const))

@Injectable({ scope: Scope.REQUEST })
class NameLoader extends Loader<number, string> {
  protected load(ids: readonly number[]) {
    calls.push(ids)
    return answer(ids)
  }

  limit(most: number) {
    this.maxBatch = most
  }
}

afterEach(() => {
  vi.useRealTimers()
})

/** Runs `work` as the handler of one request, with that request's loader. */
async function inRequest<T>(work: (loader: NameLoader, c: Context) => Promise<T>): Promise<T> {
  calls = []
  answer = names
  const outcomes: Array<Promise<T>> = []

  @Controller()
  class Only {
    private app = inject(App)

    @Get()
    async run(_input: Input, c: Context) {
      const outcome = work(this.app.resolve(NameLoader, c), c)
      outcomes.push(outcome)
      await outcome.catch(() => {})
      return 'done'
    }
  }

  const app = await createApp({ controllers: [Only], logger: false })
  await app.request('/')
  await app.close()
  return outcomes[0]!
}

describe('collecting', () => {
  test('keys that are asked for one by one are read in one call, each once', async () => {
    const rows = await inRequest((loader) => Promise.all([3, 1, 3, 2].map((id) => loader.get(id))))
    expect(rows).toEqual(['name 3', 'name 1', 'name 3', 'name 2'])
    expect(calls).toEqual([[3, 1, 2]])
  })

  test('callers that get there after a different number of awaits are in the same call', async () => {
    await inRequest((loader) =>
      Promise.all(
        [0, 1, 5, 20].map(async (turns) => {
          for (let i = 0; i < turns; i++) await undefined
          return loader.get(turns)
        }),
      ),
    )
    expect(calls).toEqual([[0, 1, 5, 20]])
  })

  test('a key asked for later in the request is not read again, and a new one is', async () => {
    await inRequest(async (loader) => {
      await loader.get(1)
      expect(await loader.getMany([1, 2])).toEqual(['name 1', 'name 2'])
    })
    expect(calls).toEqual([[1], [2]])
  })

  test('between two events of a stream it forgets its rows, and keeps what still waits', async () => {
    await inRequest(async (loader, c) => {
      await loader.get(1)
      const waiting = loader.get(2)
      renewRequest(c)
      expect(await Promise.all([waiting, loader.get(2), loader.get(1)])).toEqual([
        'name 2',
        'name 2',
        'name 1',
      ])
    })
    expect(calls).toEqual([[1], [2, 1]])
    // A request without a loader has nothing to forget.
    expect(() => renewRequest({} as Context)).not.toThrow()
  })

  test('getMany keeps the order of the keys, with undefined for a missing row', async () => {
    const rows = await inRequest((loader) => {
      answer = async () =>
        new Map([
          [2, 'two'],
          [1, 'one'],
        ])
      return loader.getMany([1, 9, 2])
    })
    expect(rows).toEqual(['one', undefined, 'two'])
  })

  test('getMany of nothing reads nothing', async () => {
    expect(await inRequest((loader) => loader.getMany([]))).toEqual([])
    expect(calls).toEqual([])
  })

  test('more keys than maxBatch are split', async () => {
    const rows = await inRequest((loader) => {
      loader.limit(2)
      return loader.getMany([1, 2, 3, 4, 5])
    })
    expect(calls).toEqual([[1, 2], [3, 4], [5]])
    expect(rows).toEqual([1, 2, 3, 4, 5].map((id) => `name ${id}`))
  })

  test('a maxBatch below 1 is an error, and not a loop without an end', async () => {
    const asked = inRequest((loader) => {
      loader.limit(0)
      return loader.get(1)
    })
    await expect(asked).rejects.toThrow('maxBatch of NameLoader must be 1 or more, not 0')
  })

  test('fake timers do not stop it', async () => {
    vi.useFakeTimers()
    expect(await inRequest((loader) => loader.get(1))).toBe('name 1')
  })
})

describe('errors', () => {
  test('an Error in the map fails its key alone', async () => {
    const rows = await inRequest((loader) => {
      answer = async () =>
        new Map<number, string | Error>([
          [1, 'one'],
          [2, new Error('locked')],
        ])
      return Promise.allSettled([loader.get(1), loader.get(2)])
    })
    expect(rows).toMatchObject([
      { status: 'fulfilled', value: 'one' },
      { status: 'rejected', reason: { message: 'locked' } },
    ])
  })

  test('when load() fails every caller gets the error, and the next get() tries again', async () => {
    await inRequest(async (loader) => {
      answer = () => Promise.reject(new Error('database away'))
      const failed = await Promise.allSettled([loader.get(1), loader.get(2)])
      expect(failed).toMatchObject([
        { reason: { message: 'database away' } },
        { reason: { message: 'database away' } },
      ])
      answer = names
      expect(await loader.get(1)).toBe('name 1')
    })
    expect(calls).toEqual([[1, 2], [1]])
  })

  test('load() that throws at once is the same', async () => {
    const asked = inRequest((loader) => {
      answer = () => {
        throw new Error('no connection')
      }
      return loader.get(1)
    })
    await expect(asked).rejects.toThrow('no connection')
  })

  test('an array in place of the map is named', async () => {
    const asked = inRequest((loader) => {
      answer = async () => ['one'] as never
      return loader.get(1)
    })
    await expect(asked).rejects.toThrow('load() of NameLoader must return a Map')
  })

  test('a failed row that nobody awaits does not end the process', async () => {
    // Vitest fails the run for a rejection that nobody handles.
    await inRequest(async (loader) => {
      answer = () => Promise.reject(new Error('database away'))
      void loader.get(1)
      void loader.getMany([1, 2])
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(calls).toEqual([[1, 2]])
  })
})

describe('clear()', () => {
  test('forgets one key, or all', async () => {
    await inRequest(async (loader) => {
      await loader.getMany([1, 2])
      loader.clear(1)
      await loader.getMany([1, 2])
      loader.clear()
      await loader.getMany([1, 2])
    })
    expect(calls).toEqual([[1, 2], [1], [1, 2]])
  })

  test('a key that still waits is read once', async () => {
    await inRequest(async (loader) => {
      const first = loader.get(1)
      loader.clear(1)
      expect(await Promise.all([first, loader.get(1)])).toEqual(['name 1', 'name 1'])
    })
    expect(calls).toEqual([[1]])
  })
})

describe('the request', () => {
  test('two requests share no row and no call', async () => {
    calls = []
    answer = names

    @Controller('names', { scope: Scope.REQUEST })
    class Names {
      private loader = inject(NameLoader)

      @Get()
      list() {
        return this.loader.getMany([1, 2])
      }
    }

    const app = await createApp({ controllers: [Names], logger: false })
    const responses = await Promise.all([app.request('/names'), app.request('/names')])
    for (const response of responses) expect(await response.json()).toEqual(['name 1', 'name 2'])
    expect(calls).toEqual([
      [1, 2],
      [1, 2],
    ])
    await app.close()
  })

  test('after its end nothing is read any more', async () => {
    // The promise is in an object, so that the handler does not wait for it.
    const { loader, left } = await inRequest(async (loader) => ({ loader, left: loader.get(1) }))
    await expect(left).rejects.toThrow('NameLoader was asked for a row after its request had ended')
    await expect(loader.get(2)).rejects.toThrow('after its request had ended')
    expect(calls).toEqual([])
  })

  test('a load() that fails after the end is logged, since nobody waits for it', async () => {
    const errors: Array<{ message: string; fields: unknown }> = []
    let fail: (error: Error) => void = () => {}
    answer = () =>
      new Promise((_, reject) => {
        fail = reject
      })

    @Controller('leaves', { scope: Scope.REQUEST })
    class Leaves {
      private loader = inject(NameLoader)

      @Get()
      async leave() {
        void this.loader.get(1)
        // Long enough for load() to be called.
        await new Promise((resolve) => setTimeout(resolve, 10))
        return 'done'
      }
    }

    const app = await createApp({
      controllers: [Leaves],
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (message, fields) => void errors.push({ message, fields }),
      },
    })
    expect((await app.request('/leaves')).status).toBe(200)
    expect(errors).toEqual([])
    fail(new Error('database away'))
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]).toMatchObject({
      message: 'NameLoader.load() failed after its request had ended',
      fields: { error: { message: 'database away' } },
    })
    await app.close()
  })

  test('one line also when load() returns an error for a key, after its request had ended', async () => {
    const errors: Array<{ message: string; fields: unknown }> = []
    let fail: (error: Error) => void = () => {}
    answer = () =>
      new Promise((resolve) => {
        fail = (error: Error) => resolve(new Map([[1, error]]))
      })

    @Controller('leaves', { scope: Scope.REQUEST })
    class Leaves {
      private loader = inject(NameLoader)

      @Get()
      async leave() {
        void this.loader.get(1)
        // Long enough for load() to be called.
        await new Promise((resolve) => setTimeout(resolve, 10))
        return 'done'
      }
    }

    const app = await createApp({
      controllers: [Leaves],
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (message, fields) => void errors.push({ message, fields }),
      },
    })
    expect((await app.request('/leaves')).status).toBe(200)
    expect(errors).toEqual([])
    fail(new Error('database away'))
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]).toMatchObject({
      message: 'NameLoader.load() returned an error after its request had ended',
      fields: { error: { message: 'database away' } },
    })
    await app.close()
  })

  test('a loader with an onRequestEnd of its own ends without super', async () => {
    calls = []
    answer = names
    const seen: Own[] = []
    let atEnd: string | undefined

    @Injectable({ scope: Scope.REQUEST })
    class Own extends NameLoader implements OnRequestEnd {
      async onRequestEnd() {
        // Its own hook may still read.
        atEnd = await this.get(2)
      }
    }

    @Controller('own', { scope: Scope.REQUEST })
    class Uses {
      private own = inject(Own)

      @Get()
      get() {
        seen.push(this.own)
        return this.own.get(1)
      }
    }

    const app = await createApp({ controllers: [Uses], logger: false })
    await app.request('/own')
    expect(atEnd).toBe('name 2')
    await expect(seen[0]!.get(1)).rejects.toThrow('after its request had ended')
    expect(calls).toEqual([[1], [2]])
    await app.close()
  })

  // In an app without middleware and without guards nothing else is in front of the router.
  test.each([true, false])('ends for a mounted router without guards (public: %s)', async (open) => {
    calls = []
    answer = names
    const seen: NameLoader[] = []
    const app = await createApp({
      controllers: [],
      mount: [
        {
          path: 'mounted',
          public: open,
          router: () => {
            const app = inject(App)
            return new Hono().get('/', async (c) => {
              const loader = app.resolve(NameLoader, c)
              seen.push(loader)
              return c.json(await loader.getMany([1, 2]))
            })
          },
        },
      ],
      logger: false,
    })
    expect(await (await app.request('/mounted')).json()).toEqual(['name 1', 'name 2'])
    expect(calls).toEqual([[1, 2]])
    await expect(seen[0]!.get(3)).rejects.toThrow('after its request had ended')
    expect(app.plainRoutes()).toEqual([])
    await app.close()
  })
})

describe('the scope', () => {
  const boot = (options: AppOptions) => createApp({ ...options, logger: false })

  test('a loader that is a singleton stops the boot', async () => {
    @Injectable()
    class Shared extends Loader<number, string> {
      protected load(ids: readonly number[]) {
        return names(ids)
      }
    }
    await expect(boot({ controllers: [], providers: [Shared] })).rejects.toThrow(
      /singleton Shared cannot inject request-scoped Token\(CONTEXT\)\. Make Shared request-scoped/,
    )
  })

  test('a singleton that injects a loader stops the boot', async () => {
    @Injectable()
    class Service {
      loader = inject(NameLoader)
    }
    await expect(boot({ controllers: [], providers: [Service] })).rejects.toThrow(
      /singleton Service cannot inject request-scoped NameLoader/,
    )
  })

  test('a transient loader is refused, since it would collect nothing', async () => {
    @Injectable({ scope: Scope.TRANSIENT })
    class Each extends Loader<number, string> {
      protected load(ids: readonly number[]) {
        return names(ids)
      }
    }

    @Controller('each')
    class Uses {
      private each = inject(Each)

      @Get()
      get() {
        return this.each.get(1)
      }
    }
    await expect(boot({ controllers: [Uses] })).rejects.toThrow('the loader Each is transient')
  })

  test('a loader that its registration makes transient is refused too', async () => {
    @Controller('uses')
    class Uses {
      private names = inject(NameLoader)

      @Get()
      get() {
        return this.names.get(1)
      }
    }
    const providers = [{ provide: NameLoader, useClass: NameLoader, scope: Scope.TRANSIENT }]
    await expect(boot({ controllers: [Uses], providers })).rejects.toThrow(
      'the loader NameLoader is transient',
    )
  })
})

test('a key whose row was an error is read again, and the others are not', async () => {
  await inRequest(async (loader) => {
    answer = async (ids) => new Map(ids.map((id) => [id, id === 1 ? new Error('locked') : `name ${id}`]))
    const first = loader.get(1)
    // Who asks for it while it is read shares the answer.
    expect(loader.get(1)).toBe(first)
    await Promise.all([expect(first).rejects.toThrow('locked'), loader.get(2)])
    answer = names
    expect(await loader.getMany([1, 2])).toEqual(['name 1', 'name 2'])
    expect(calls).toEqual([[1, 2], [1]])
  })
})

test('maxBatch is whole, or Infinity', async () => {
  await inRequest(async (loader) => {
    for (const most of [2.5, Number.NaN]) {
      loader.limit(most)
      await expect(loader.getMany([1, 2, 3, 4, 5])).rejects.toThrow('maxBatch of NameLoader must be ')
    }
    expect(calls).toEqual([])
    loader.limit(Number.POSITIVE_INFINITY)
    await loader.getMany([1, 2, 3])
    expect(calls).toEqual([[1, 2, 3]])
  })
})

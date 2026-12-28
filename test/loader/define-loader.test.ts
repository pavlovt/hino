// A loader made from a function: it has to be what a class that extends Loader is.
import type { Context } from 'hono'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
  App,
  type AppOptions,
  Controller,
  createApp,
  Get,
  Injectable,
  type Input,
  inject,
  Scope,
} from '../../src/index.js'
import { defineLoader, Loader } from '../../src/loader/index.js'

let calls: unknown[][] = []
beforeEach(() => {
  calls = []
})

@Injectable()
class Library {
  async names(ids: readonly number[]) {
    calls.push([...ids])
    return ids.filter((id) => id < 100).map((id) => ({ id, name: `name ${id}` }))
  }

  /** The first books of several categories, in one call. */
  async books(ids: readonly number[], first: number) {
    calls.push([first, ...ids])
    return new Map(ids.map((id) => [id, Array.from({ length: first }, (_, n) => `${id}-${n}`)]))
  }
}

const NameLoader = defineLoader(async function names(ids: readonly number[]) {
  const rows = await inject(Library).names(ids)
  return new Map(rows.map(({ id, name }) => [id, name]))
})

const BooksLoader = defineLoader(
  async (keys: readonly { id: number; first: number }[]) => {
    const library = inject(Library)
    const found = new Map<{ id: number; first: number }, string[]>()
    for (const first of new Set(keys.map((key) => key.first))) {
      const ids = keys.filter((key) => key.first === first).map(({ id }) => id)
      // Other objects than the ones that were asked for: the option `key` says which they are.
      for (const [id, books] of await library.books(ids, first)) found.set({ id, first }, books)
    }
    return found
  },
  { key: ({ id, first }) => `${id}:${first}`, name: 'BooksLoader' },
)

/** Runs `work` as the handler of one request, and gives what came of it. */
async function inRequest<T>(work: (app: App, c: Context) => Promise<T>, options: AppOptions = {}) {
  const outcomes: Array<Promise<T>> = []

  @Controller()
  class Only {
    private app = inject(App)

    @Get()
    async run(_input: Input, c: Context) {
      const outcome = work(this.app, c)
      outcomes.push(outcome)
      await outcome.catch(() => {})
      return 'done'
    }
  }

  const app = await createApp({ controllers: [Only], logger: false, ...options })
  await app.request('/')
  await app.close()
  return outcomes[0]!
}

describe('defineLoader', () => {
  test('collects the keys, and its function can inject', async () => {
    const rows = await inRequest((app, c) => {
      const loader = app.resolve(NameLoader, c)
      expect(loader).toBeInstanceOf(Loader)
      return Promise.all([loader.get(3), loader.get(1), loader.get(3), loader.get(100)])
    })
    expect(rows).toEqual(['name 3', 'name 1', 'name 3', undefined])
    expect(calls).toEqual([[3, 1, 100]])
  })

  test('is injected as a class is, one for each request', async () => {
    const seen: unknown[] = []

    @Controller('names', { scope: Scope.REQUEST })
    class Names {
      private loader = inject(NameLoader)
      private app = inject(App)

      @Get()
      list(_input: Input, c: Context) {
        expect(this.app.resolve(NameLoader, c)).toBe(this.loader)
        seen.push(this.loader)
        return Promise.all([this.loader.get(1), this.loader.get(2)])
      }
    }

    const app = await createApp({ controllers: [Names], logger: false })
    for (const response of await Promise.all([app.request('/names'), app.request('/names')])) {
      expect(await response.json()).toEqual(['name 1', 'name 2'])
    }
    expect(new Set(seen).size).toBe(2)
    expect(calls).toEqual([
      [1, 2],
      [1, 2],
    ])
    await app.close()
  })

  test('two loaders share no rows, also when they are made alike', async () => {
    const make = (word: string) =>
      defineLoader((ids: readonly number[]) => {
        calls.push([word, ...ids])
        return new Map(ids.map((id) => [id, `${word} ${id}`]))
      })
    const [One, Two] = [make('one'), make('two')]
    const rows = await inRequest((app, c) =>
      Promise.all([app.resolve(One, c).get(1), app.resolve(Two, c).get(1), app.resolve(One, c).get(1)]),
    )
    expect(rows).toEqual(['one 1', 'two 1', 'one 1'])
    expect(calls).toEqual([
      ['one', 1],
      ['two', 1],
    ])
  })

  test('a singleton cannot inject it', async () => {
    @Injectable()
    class Service {
      loader = inject(NameLoader)
    }
    await expect(createApp({ providers: [Service], logger: false })).rejects.toThrow(
      /singleton Service cannot inject request-scoped names/,
    )
  })

  test('a test can put another one in its place', async () => {
    const Fake = defineLoader((ids: readonly number[]) => new Map(ids.map((id) => [id, 'fake'])))
    const row = await inRequest((app, c) => app.resolve(NameLoader, c).get(1), {
      providers: [{ provide: NameLoader, useClass: Fake }],
    })
    expect(row).toBe('fake')
    expect(calls).toEqual([])
  })

  test('maxBatch splits the keys', async () => {
    const Small = defineLoader(
      (ids: readonly number[]) => {
        calls.push([...ids])
        return new Map(ids.map((id) => [id, id]))
      },
      { maxBatch: 2 },
    )
    expect(await inRequest((app, c) => app.resolve(Small, c).getMany([1, 2, 3]))).toEqual([1, 2, 3])
    expect(calls).toEqual([[1, 2], [3]])
  })
})

describe('the option key', () => {
  test('a field with arguments: equal keys are one, and those with the same arguments are read together', async () => {
    const rows = await inRequest((app, c) => {
      const loader = app.resolve(BooksLoader, c)
      return loader.getMany([
        { id: 1, first: 2 },
        { id: 2, first: 2 },
        { id: 1, first: 1 },
        { id: 1, first: 2 },
      ])
    })
    expect(rows).toEqual([['1-0', '1-1'], ['2-0', '2-1'], ['1-0'], ['1-0', '1-1']])
    expect(calls).toEqual([
      [2, 1, 2],
      [1, 1],
    ])
  })

  test('clear() takes an equal key', async () => {
    await inRequest(async (app, c) => {
      const loader = app.resolve(BooksLoader, c)
      await loader.get({ id: 1, first: 1 })
      await loader.get({ id: 1, first: 1 })
      loader.clear({ id: 1, first: 1 })
      await loader.get({ id: 1, first: 1 })
      loader.clear()
      await loader.get({ id: 1, first: 1 })
    })
    expect(calls).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ])
  })

  test('an object without it is an error, and not a loader that collects nothing', async () => {
    const Pairs = defineLoader((keys: readonly { id: number }[]) => new Map(keys.map((key) => [key, key.id])))
    await expect(inRequest((app, c) => app.resolve(Pairs, c).get({ id: 1 }))).rejects.toThrow(
      /a key of the loader .* is an object/,
    )
  })
})

describe('errors', () => {
  test('an Error in the map fails its key alone, and load() that throws fails all', async () => {
    const Some = defineLoader((ids: readonly number[]) => {
      if (ids.includes(9)) throw new Error('database away')
      return new Map(ids.map((id) => [id, id === 2 ? new Error('locked') : id]))
    })
    await inRequest(async (app, c) => {
      const loader = app.resolve(Some, c)
      expect(await Promise.allSettled([loader.get(1), loader.get(2)])).toMatchObject([
        { value: 1 },
        { reason: { message: 'locked' } },
      ])
      await expect(loader.get(9)).rejects.toThrow('database away')
    })
  })

  test('they have the name of the function, or the option', async () => {
    const left = await inRequest(async (app, c) => [app.resolve(NameLoader, c), app.resolve(BooksLoader, c)])
    await expect((left[0] as InstanceType<typeof NameLoader>).get(1)).rejects.toThrow(
      'names was asked for a row after its request had ended',
    )
    await expect((left[1] as InstanceType<typeof BooksLoader>).get({ id: 1, first: 1 })).rejects.toThrow(
      'BooksLoader was asked',
    )
    const Wrong = defineLoader(async (ids: readonly number[]) => ids as never, { name: 'WrongLoader' })
    await expect(inRequest((app, c) => app.resolve(Wrong, c).get(1))).rejects.toThrow(
      'load() of WrongLoader must return a Map',
    )
  })

  test('a failed row that nobody awaits does not end the process', async () => {
    // Vitest fails the run for a rejection that nobody handles.
    const load = vi.fn(() => Promise.reject(new Error('database away')))
    const Failing = defineLoader<number, string>(load)
    await inRequest(async (app, c) => {
      void app.resolve(Failing, c).get(1)
      void app.resolve(Failing, c).get({} as never)
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    expect(load).toHaveBeenCalledOnce()
  })
})

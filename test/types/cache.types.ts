// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { Redis } from 'ioredis'
import { z } from 'zod'
import { Cache, type Cached, cache, redisStore } from '../../src/cache/index.js'
import type { ClientResult, Jsonify } from '../../src/client/index.js'
import { inject } from '../../src/index.js'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Expect<T extends true> = T

const UserId = z.string().brand<'UserId'>()
type UserId = z.output<typeof UserId>
type Cents = number & { __brand: 'cents' }

/** A branded value is still one after JSON, for the cache and for the client. */
export type Brands = [
  Expect<Equal<Cached<UserId>, UserId>>,
  Expect<Equal<Cached<Cents>, Cents>>,
  Expect<Equal<Cached<{ id: UserId; all: Cents[] }>, { id: UserId; all: Cents[] }>>,
  Expect<Equal<ClientResult<Promise<UserId>>, UserId>>,
  Expect<Equal<ClientResult<{ id: UserId; price?: Cents }>, { id: UserId; price?: Cents }>>,
]

/** A tuple keeps its shape, element by element, and an array stays an array. */
export type Tuples = [
  Expect<Equal<Cached<[number, Date]>, [number, string]>>,
  Expect<Equal<Cached<readonly [UserId, Date?]>, [UserId, string?]>>,
  Expect<Equal<Cached<[Date, ...number[]]>, [string, ...number[]]>>,
  Expect<Equal<Cached<[...number[], Date]>, [...number[], string]>>,
  Expect<Equal<Cached<[]>, []>>,
  Expect<Equal<ClientResult<{ range: [from: Date, to: Date] }>, { range: [from: string, to: string] }>>,
  Expect<Equal<Jsonify<Date[]>, string[]>>,
  Expect<Equal<Jsonify<readonly Date[]>, string[]>>,
  Expect<Equal<Jsonify<RegExpMatchArray>, string[]>>,
  Expect<Equal<Jsonify<any>, any>>,
  Expect<Equal<Jsonify<unknown>, unknown>>,
]

interface User {
  id: number
  name?: string
  joined: Date
}

declare const load: () => Promise<User | null>
declare const untyped: () => any

export async function uses() {
  const values = inject(Cache)
  const options = { ttl: 1000, tags: ['users'] }

  // The type comes from the load, as it is after JSON.
  const user = await values.getOrSet('u', load, options)
  const joined: string | undefined = user?.joined
  const none: null extends typeof user ? true : false = true
  // @ts-expect-error a `Date` comes back as a string
  user?.joined.getTime()

  const count: number = await values.getOrSet('n', () => 1, options)
  const list: string[] = await values.getOrSet('l', async () => ['a'], options)
  // What is `any` stays `any`.
  const loose: { anything: number } = await values.getOrSet('a', untyped, options)

  const read = await values.get<User>('u')
  // @ts-expect-error it may not be there
  read.id
  const id: number | undefined = read?.id

  // What is not named is not known.
  const unknown = await values.get('u')
  // @ts-expect-error
  unknown.id

  // @ts-expect-error every entry has a lifetime
  await values.set('k', 1, {})
  // @ts-expect-error every entry has a lifetime
  await values.getOrSet('k', () => 1)

  return { joined, none, count, list, loose, id }
}

// An ioredis instance is a client for the store as it is.
cache({ store: redisStore(new Redis()) })

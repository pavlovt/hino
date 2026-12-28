// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { Injectable, inject, Scope } from '../../src/index.js'
import { defineLoader, Loader } from '../../src/loader/index.js'

interface Author {
  id: number
  name: string
}
declare const authors: Author[]

@Injectable({ scope: Scope.REQUEST })
class AuthorLoader extends Loader<number, Author> {
  protected override maxBatch = 100

  protected async load(ids: readonly number[]) {
    return new Map(authors.filter(({ id }) => ids.includes(id)).map((author) => [author.id, author]))
  }
}

/** A map at once, without a promise, and an error for one key. */
class SyncLoader extends Loader<string, Author> {
  protected load(ids: readonly string[]) {
    return new Map<string, Author | Error>(ids.map((id) => [id, new Error('no')]))
  }
}

class ArrayLoader extends Loader<number, Author> {
  // @ts-expect-error: a map, not an array in the order of the keys
  protected async load(ids: readonly number[]) {
    return ids.map((id) => authors[id]!)
  }
}

class OtherKeys extends Loader<number, Author> {
  // @ts-expect-error: the keys are numbers
  protected async load(ids: readonly string[]) {
    return new Map<number, Author>(ids.map((id) => [Number(id), authors[0]!]))
  }
}

export async function use(loader: AuthorLoader) {
  const one: Author | undefined = await loader.get(1)
  const many: Array<Author | undefined> = await loader.getMany([1, 2])
  // @ts-expect-error: a key may have no row
  const sure: Author = await loader.get(1)
  // @ts-expect-error: the key is a number
  loader.get('1')
  // @ts-expect-error: only the loader itself calls it
  loader.load([1])
  loader.clear()
  loader.clear(1)
  return [one, many, sure]
}

export { ArrayLoader, OtherKeys, SyncLoader }

/** The types of a loader from a function come from the function. */
const AuthorOf = defineLoader(
  async (ids: readonly number[]) => new Map(authors.map((author) => [ids[0]!, author])),
)
const Failing = defineLoader(
  (ids: readonly string[]) => new Map<string, Author | Error>(ids.map((id) => [id, new Error('no')])),
)
const WithArguments = defineLoader(
  async (keys: readonly { id: number; first: number }[]) => new Map(keys.map((key) => [key, authors])),
  { key: ({ id, first }) => `${id}:${first}`, maxBatch: 100 },
)
// @ts-expect-error: a map, not an array in the order of the keys
defineLoader(async (ids: readonly number[]) => ids.map((id) => authors[id]!))

@Injectable({ scope: Scope.REQUEST })
export class Uses {
  private authors = inject(AuthorOf)
  private failing = inject(Failing)
  private pages = inject(WithArguments)

  async all() {
    const one: Author | undefined = await this.authors.get(1)
    // @ts-expect-error: the key is a number
    this.authors.get('1')
    const two: Author | undefined = await this.failing.get('a')
    const list: Author[] | undefined = await this.pages.get({ id: 1, first: 2 })
    // @ts-expect-error: the arguments are a part of the key
    this.pages.get({ id: 1 })
    return [one, two, list]
  }
}

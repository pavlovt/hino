// Compile-time checks. This file is type-checked by `pnpm typecheck` and never run.
import { Injectable, Scope } from '../../src/index.js'
import { Loader } from '../../src/loader/index.js'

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

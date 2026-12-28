# Batching: many reads as one

A list of 50 books that shows the author of each asks the database 51 times when every book reads its
own author. A `Loader` of `hinojs/loader` collects what a request asks for and reads it at once.

It needs no plugin and no package, and nothing in it is about GraphQL, where the problem is best known: it
works in any service or handler.

## The 51 queries

```ts
interface Book {
  title: string
  authorId: number
}

async function withAuthor({ title, authorId }: Book) {
  const author = await library.author(authorId) // select … where id = …
  return { title, author: author?.name }
}

const books: Book[] = await library.books()
const shown = await Promise.all(books.map((book) => withAuthor(book)))
```

`withAuthor` is right for one book. For 50 it is one query for the books and 50 for their authors,
and most of those authors are the same few. The [batching example](../examples/batching/app.ts) counts
the calls of its database, with 50 books by 10 authors:

| | Calls |
|---|---|
| every book reads its author | 51 |
| with a loader | 2 |

Where one place has the whole list, you need no loader: collect the ids there and read them with one
query, or let the database join. A loader is for code that sees one row at a time, such as a service that
several callers use, or a GraphQL resolver.

## Write a loader

```ts
import { Injectable, inject, Scope } from 'hinojs'
import { Loader } from 'hinojs/loader'

interface Author {
  id: number
  name: string
}

@Injectable()
class Library {
  async authorsById(ids: readonly number[]): Promise<Author[]> {
    return [] // select … where id in (…)
  }
}

@Injectable({ scope: Scope.REQUEST })
class AuthorLoader extends Loader<number, Author> {
  private library = inject(Library)

  protected async load(ids: readonly number[]) {
    const authors = await this.library.authorsById(ids)
    return new Map(authors.map((author) => [author.id, author]))
  }
}
```

`load()` gets the keys that were asked for, each once, and returns a map from the key to its row.
The order does not matter, and a key without a row is left out of the map.

**The keys of the map must be the ones that were asked for**, compared as a `Map` does. A driver that
returns a `bigint` column as text gives the key `'7'` where `7` was asked for, and every row is then
missing. For a key of two parts use a string, such as `` `${tenant}:${id}` ``: two objects are never the
same key.

### From a function

`defineLoader()` makes the same class from the function alone. The types of the key and the row come from it:

```ts
import { Injectable, inject } from 'hinojs'
import { defineLoader } from 'hinojs/loader'

@Injectable()
class Library {
  async authorsById(ids: readonly number[]): Promise<Array<{ id: number; name: string }>> {
    return [] // select … where id in (…)
  }
}

const AuthorLoader = defineLoader(async (ids: readonly number[]) => {
  const authors = await inject(Library).authorsById(ids)
  return new Map(authors.map((author) => [author.id, author]))
})
```

Use it as a class: `inject(AuthorLoader)`, or `app.resolve(AuthorLoader, c)`. Each request has one of its own.

**Call `inject()` first**, before the function has waited for something. After an `await` it throws.

| Option | Meaning |
|---|---|
| `key` | makes a text or a number of a key that is an object: see [A field with arguments](#a-field-with-arguments) |
| `maxBatch` | the largest number of keys for one call. Default 1000 |
| `name` | the name in errors and in the log. Default: the name of the function, if it has one |

## Use it

A class that is one for each request injects it:

```ts
@Controller('books', { scope: Scope.REQUEST })
class BookController {
  private authors = inject(AuthorLoader)

  @Get('authors')
  authorsOfTheMonth() {
    return this.authors.getMany([7, 9])
  }
}
```

A singleton has no request, so it resolves the loader where it has the context:

```ts
@Injectable()
class BookView {
  private app = inject(App)

  authorOf(book: { authorId: number }, c: Context) {
    return this.app.resolve(AuthorLoader, c).get(book.authorId)
  }
}
```

| Call | Gives |
|---|---|
| `get(key)` | the row, or `undefined` when there is none |
| `getMany(keys)` | the rows in the order of the keys, with `undefined` for a missing one |
| `clear(key)` | forgets the row, so that the next `get` reads it again: call it after a write |
| `clear()` | forgets every row |

**Do not await in a loop.** `for (const book of books) await authors.get(book.authorId)` asks for the
second author when the first has arrived, and nothing can be collected. Ask for all and wait once, with
`Promise.all`.

## When it reads

`load()` runs when everything in the process that can go on without waiting has gone on. So callers that
reach `get()` after a few more awaits than others are in the same call. A caller that waited for a query
of its own comes later and is in the next one.

At most 1000 keys go into one call, and more are split over several that run at the same time. Set
another number where the database takes fewer parameters, such as the 100 of Cloudflare D1:

```ts
@Injectable({ scope: Scope.REQUEST })
class ProductLoader extends Loader<number, { id: number }> {
  protected override maxBatch = 100

  protected load(ids: readonly number[]) {
    return new Map(ids.map((id) => [id, { id }]))
  }
}
```

## One for each request

A loader keeps its rows until the request ends, so the same key is read once. A key that failed is read again when it is asked for again. It is not a cache over
requests, which [`hinojs/cache`](cache.md) is: a row that one user may see must not be there for the
next, and Hino checks that.

- A loader without `Scope.REQUEST` is refused, when the app boots or when it is first created. So is a
  singleton that injects one.
- After the end of the request `get()` rejects. Await what it returns before the handler returns. On an
  [`@Sse()` stream](streaming.md) the request ends with the stream, which can be long: `clear()` before each round
  reads new rows.
- In a mutation of [GraphQL](#in-graphql) the rows are kept for one field of `Mutation`, not for the request.
- A [job](jobs.md), a queue consumer and a [command](tasks.md) have no request, and so no loader. They have
  the whole list in most cases: read it with one query.

**In a transaction, read without it.** Everything collected is read once, for all callers together, and in the
transaction of whoever asked first, or in none. A service that has to see its own writes asks the
[repository](repositories.md).

A loader reads what it is asked for, whoever asks. Who may see a row is checked where it was
before: in the service that gives it out, or in the condition of the query.

## Errors

- **`load()` throws:** every caller of that call gets the error. The keys are forgotten, so a later
  `get()` tries again.
- **One row fails:** put an `Error` in the map as its row. `get()` rejects for that key, and the others
  get their rows.
- **`getMany()`** rejects when one of its keys does. To go on with the rest, call `get()` for each with
  `Promise.allSettled`.
- **`load()` fails after the request has ended**, because the handler did not wait: the error is logged.

An error reaches the client as any other: see [Errors](errors.md).

## In GraphQL

GraphQL calls the resolver of a field once for each object of a list, which makes the 51 queries
without a loop that anyone wrote. A resolver gets the Hono context, and resolves the loader with it:

```ts
@Injectable()
class Resolvers {
  private app = inject(App)
  private library = inject(Library)

  books = async () => {
    const books: Array<{ title: string; authorId: number }> = await this.library.books()
    return books.map((book) => ({
      ...book,
      author: (_: unknown, c: Context) => this.app.resolve(AuthorLoader, c).get(book.authorId),
    }))
  }
}
```

The fields of `Mutation` run one after the other, and every loader forgets its rows before each: in
`mutation { a: raisePrice { price } b: raisePrice { price } }`, `b` reads the price that it wrote and not the one that `a` read. Inside
of one field the keys are collected as always. A method that asks a loader, writes, and asks again still calls `clear(key)`
after the write. The fields of a query share the rows.

### A field with arguments

A loader has one key for each row that is asked for. For a field with arguments, such as `Category.books(first:)`, put the
arguments into the key, as text beside the id. In `load`, read the keys with the same arguments together:

```ts
import type { Context } from 'hono'

@Injectable({ scope: Scope.REQUEST })
class CategoryBooksLoader extends Loader<string, Book[]> {
  private library = inject(Library)

  protected async load(keys: readonly string[]) {
    const groups = new Map<string, number[]>() // arguments -> the ids that asked with them
    for (const key of keys) {
      const [id, args] = JSON.parse(key) as [number, string]
      groups.set(args, [...(groups.get(args) ?? []), id])
    }
    const found = new Map<string, Book[]>()
    for (const [args, ids] of groups) {
      const books = await this.library.booksOfCategories(ids, JSON.parse(args))
      for (const id of ids) found.set(JSON.stringify([id, args]), books.get(id) ?? [])
    }
    return found
  }
}

@Resolver('Category')
class CategoryResolvers {
  private app = inject(App)

  @ResolveField()
  books(category: { id: number }, args: { first: number }, c: Context) {
    return this.app.resolve(CategoryBooksLoader, c).get(JSON.stringify([category.id, JSON.stringify(args)]))
  }
}
```

GraphQL gives the arguments in the order of the schema, so equal arguments are equal as text.

With [`defineLoader()`](#from-a-function) the key can be an object. The option `key` says which keys are the same:

```ts
import { inject } from 'hinojs'
import { defineLoader } from 'hinojs/loader'

interface BooksKey {
  id: number
  first: number
}

const BooksOfCategory = defineLoader(
  async (keys: readonly BooksKey[]) => {
    const library = inject(Library)
    const found = new Map<BooksKey, Book[]>()
    for (const first of new Set(keys.map((key) => key.first))) {
      const same = keys.filter((key) => key.first === first)
      const books = await library.booksOfCategories(same.map(({ id }) => id), { first })
      for (const key of same) found.set(key, books.get(key.id) ?? [])
    }
    return found
  },
  { key: ({ id, first }) => `${id}:${first}` },
)
```

A resolver calls `get({ id: category.id, first: args.first })`. Without `key` an object as a key is an error.

The endpoint itself is in [GraphQL](graphql.md).

## Count the queries in a test

A loader that does not collect gives the right answer, only slowly, so no other test finds it. Give
[`memoryDatabase()`](repositories.md#testing) a `logger` and count the queries. A longer list must not need more of them:

```ts
import { memoryDatabase } from 'hinojs/drizzle'
import { createTestApp } from 'hinojs/testing'
import { expect, test } from 'vitest'

test('the authors of a list are one query', async () => {
  const queries: string[] = []
  const app = await createTestApp({
    controllers: [BookController],
    overrides: [
      await memoryDatabase(Database, { migrations, logger: { logQuery: (query) => queries.push(query) } }),
    ],
  })
  // ... insert 20 books by 10 authors
  const queriesOf = async (path: string) => {
    queries.length = 0
    expect((await app.request(path)).status).toBe(200)
    return queries.length
  }

  expect(await queriesOf('/books?limit=20')).toBe(2)
  expect(await queriesOf('/books?limit=1')).toBe(2)
  await app.close()
})
```

The migrations are not counted. Both `memoryDatabase()`, for PostgreSQL and for SQLite, have the option.

## Example

The [batching example](../examples/batching/app.ts) has the same list with and without a loader, and a
test that counts the calls of the database.

/**
 * Batching: a list of 50 books and the author of each, read with 2 calls of the database
 * and not 51, by a Loader that lives for one request.
 *
 * Guide: docs/batching.md
 *
 * Not like Nest: no `dataloader` package and no `context: { loaders }` to fill for each
 * request. A loader is a class with `@Injectable({ scope: Scope.REQUEST })`, and who needs it
 * injects it.
 */
import { type AppOptions, Controller, createApp, Get, Injectable, inject, Scope } from 'hinojs'
import { defineLoader, Loader } from 'hinojs/loader'

interface Author {
  id: number
  name: string
}
interface Book {
  title: string
  authorId: number
}

/** Stands for a database, and counts how often it is asked. */
@Injectable()
export class Library {
  calls = 0
  #authors: Author[] = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `Author ${i + 1}` }))
  #books: Book[] = Array.from({ length: 50 }, (_, i) => ({ title: `Book ${i + 1}`, authorId: (i % 10) + 1 }))

  async books(): Promise<Book[]> {
    this.calls++
    return this.#books
  }

  /** select … where id = … */
  async author(id: number): Promise<Author | undefined> {
    this.calls++
    return this.#authors.find((author) => author.id === id)
  }

  /** select … where id in (…) */
  async authorsById(ids: readonly number[]): Promise<Author[]> {
    this.calls++
    return this.#authors.filter((author) => ids.includes(author.id))
  }

  /** select … where author_id in (…) */
  async booksOf(authorIds: readonly number[]): Promise<Book[]> {
    this.calls++
    return this.#books.filter((book) => authorIds.includes(book.authorId))
  }
}

@Injectable({ scope: Scope.REQUEST })
class AuthorLoader extends Loader<number, Author> {
  private library = inject(Library)

  /** Called once with the keys that everybody asked for. */
  protected async load(ids: readonly number[]) {
    const authors = await this.library.authorsById(ids)
    return new Map(authors.map((author) => [author.id, author]))
  }
}

/** The same from a function, for a loader that needs no more than its `load`. */
const TitlesLoader = defineLoader(async (authorIds: readonly number[]) => {
  const books = await inject(Library).booksOf(authorIds)
  return new Map(
    authorIds.map((id) => [id, books.filter((book) => book.authorId === id).map(({ title }) => title)]),
  )
})

// It injects a loader, so it is one for each request too.
@Controller('books', { scope: Scope.REQUEST })
class BookController {
  private library = inject(Library)
  private authors = inject(AuthorLoader)
  private titles = inject(TitlesLoader)

  @Get()
  async list() {
    const books = await this.library.books()
    return Promise.all(books.map((book) => this.withAuthor(book)))
  }

  /** Each author with their books: the titles of all of them are one call. */
  @Get('by-author')
  async byAuthor() {
    const authors = await this.library.authorsById([1, 2, 3])
    return Promise.all(authors.map(async ({ id, name }) => ({ name, titles: await this.titles.get(id) })))
  }

  /** The same answer, for comparison: every book asks the database for itself. */
  @Get('one-by-one')
  async oneByOne() {
    const books = await this.library.books()
    return Promise.all(
      books.map(async ({ title, authorId }) => ({
        title,
        author: (await this.library.author(authorId))?.name,
      })),
    )
  }

  /** Written for one book. It does not know that there are others. */
  private async withAuthor({ title, authorId }: Book) {
    const author = await this.authors.get(authorId)
    return { title, author: author?.name }
  }
}

export const options = { controllers: [BookController] } satisfies AppOptions

export const buildApp = () => createApp(options)

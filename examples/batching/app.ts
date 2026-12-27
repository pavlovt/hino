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
import { Loader } from 'hinojs/loader'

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

// It injects a loader, so it is one for each request too.
@Controller('books', { scope: Scope.REQUEST })
class BookController {
  private library = inject(Library)
  private authors = inject(AuthorLoader)

  @Get()
  async list() {
    const books = await this.library.books()
    return Promise.all(books.map((book) => this.withAuthor(book)))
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

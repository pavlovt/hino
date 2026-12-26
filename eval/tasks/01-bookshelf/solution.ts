import {
  Controller,
  createApp,
  Delete,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
} from 'hinojs'
import { z } from 'zod'

const Book = z.object({ id: z.number(), title: z.string(), year: z.number(), tags: z.array(z.string()) })

const add = {
  body: z.object({
    title: z.string().min(1).max(100),
    year: z.number().int(),
    tags: z.array(z.string()).default([]),
  }),
  response: Book,
}
const list = {
  query: z.object({ tag: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(10) }),
  response: z.array(Book),
}
const one = { params: z.object({ id: z.coerce.number().int() }) }

@Injectable()
class Shelf {
  private books: z.infer<typeof Book>[] = []
  private last = 0

  add(book: Omit<z.infer<typeof Book>, 'id'>) {
    const added = { id: ++this.last, ...book }
    this.books.push(added)
    return added
  }
  list(limit: number, tag?: string) {
    return this.books.filter((book) => tag === undefined || book.tags.includes(tag)).slice(0, limit)
  }
  get(id: number) {
    const book = this.books.find((entry) => entry.id === id)
    if (!book) throw new NotFoundException(`No book ${id}`)
    return book
  }
  remove(id: number) {
    this.books.splice(this.books.indexOf(this.get(id)), 1)
  }
}

@Controller('books')
class BookController {
  private shelf = inject(Shelf)

  @Post('', add)
  add({ body }: Input<typeof add>) {
    return this.shelf.add(body)
  }

  @Get('', list)
  list({ query }: Input<typeof list>) {
    return this.shelf.list(query.limit, query.tag)
  }

  @Get(':id', { ...one, response: Book })
  get({ params }: Input<typeof one>) {
    return this.shelf.get(params.id)
  }

  @Delete(':id', one)
  remove({ params }: Input<typeof one>) {
    this.shelf.remove(params.id)
  }
}

export async function build() {
  return createApp({ controllers: [BookController] })
}

import {
  ConflictException,
  Controller,
  createApp,
  createToken,
  Delete,
  Get,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Post,
} from 'hinojs'
import { z } from 'zod'

export interface Deps {
  copies: Record<string, number>
  record(loan: { member: string; book: string }): Promise<void>
}
const Register = createToken<Deps>('Register')

class NotInLibrary extends Error {}
class NoCopies extends Error {
  constructor(readonly book: string) {
    super('Every copy is lent')
  }
}

@Injectable()
class Library {
  private register = inject(Register)
  private available = new Map(Object.entries(this.register.copies))
  private loans = new Map<number, { id: number; member: string; book: string }>()
  private last = 0

  copies(book: string) {
    const left = this.available.get(book)
    if (left === undefined) throw new NotInLibrary(`No book ${book}`)
    return left
  }
  async lend(member: string, book: string) {
    const left = this.copies(book)
    if (left === 0) throw new NoCopies(book)
    // Taken before the first await, so that nobody else can take the same one.
    this.available.set(book, left - 1)
    try {
      await this.register.record({ member, book })
    } catch (error) {
      this.available.set(book, this.copies(book) + 1)
      throw error
    }
    const loan = { id: ++this.last, member, book }
    this.loans.set(loan.id, loan)
    return loan
  }
  end(id: number) {
    const loan = this.loans.get(id)
    if (!loan) throw new NotInLibrary(`No loan ${id}`)
    this.loans.delete(id)
    this.available.set(loan.book, this.copies(loan.book) + 1)
  }
}

const lend = { body: z.object({ member: z.string().min(1), book: z.string().min(1) }) }
const byBook = { params: z.object({ book: z.string() }) }
const byId = { params: z.object({ id: z.coerce.number().int() }) }

@Controller()
class LibraryController {
  private library = inject(Library)

  @Post('loans', lend)
  lend({ body }: Input<typeof lend>) {
    return this.library.lend(body.member, body.book)
  }
  @Delete('loans/:id', byId)
  end({ params }: Input<typeof byId>) {
    this.library.end(params.id)
  }
  @Get('books/:book', byBook)
  book({ params }: Input<typeof byBook>) {
    return { book: params.book, available: this.library.copies(params.book) }
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [LibraryController],
    providers: [{ provide: Register, useValue: deps }],
    mapError(error) {
      if (error instanceof NotInLibrary) return new NotFoundException(error.message)
      if (error instanceof NoCopies) {
        return new ConflictException(
          { detail: error.message, book: error.book },
          { type: 'https://library.example/problems/no-copies' },
        )
      }
      return undefined
    },
  })
}

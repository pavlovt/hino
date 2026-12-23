/**
 * OpenAPI: the API description is generated from the routes' schemas, with a Swagger UI
 * page.
 *
 * Guide: docs/openapi.md
 *
 * Not like Nest: no `SwaggerModule.setup()`, no `DocumentBuilder`, and no `@ApiProperty()`
 * on DTO classes. The schemas a route already has are the description. The `@Api...`
 * decorators only add what a schema cannot say. They come from `hinojs/openapi`.
 */
import {
  type AppOptions,
  type CanActivate,
  Controller,
  createApp,
  Get,
  type Input,
  NotFoundException,
  Post,
  Public,
  UseGuards,
} from 'hinojs'
import { ApiExcludeEndpoint, ApiOperation, ApiResponse, ApiTags, openapi } from 'hinojs/openapi'
import { z } from 'zod'

// `.meta({ id })` gives a schema a name, so the document has it once under components.
const Book = z.object({ id: z.number(), title: z.string(), year: z.number().int() }).meta({ id: 'Book' })

const listBooks = { query: z.object({ year: z.coerce.number().int().optional() }), response: z.array(Book) }
const getBook = { params: z.object({ id: z.coerce.number().int() }), response: Book }
const addBook = { body: Book.omit({ id: true }), response: Book }

class TokenGuard implements CanActivate {
  canActivate() {
    return true // see examples/guards
  }
}

@Controller('books')
@ApiTags('Books')
export class BookController {
  private books = [{ id: 1, title: 'Dune', year: 1965 }]

  // Public routes are documented without a security requirement.
  @Public()
  @Get('', listBooks)
  @ApiOperation({ summary: 'List books', description: 'Newest first.' })
  list({ query }: Input<typeof listBooks>) {
    return this.books.filter((book) => !query.year || book.year === query.year)
  }

  // A 404 is not in the schemas, so it is declared.
  @Public()
  @Get(':id', getBook)
  @ApiResponse({ status: 404, description: 'No book has this id' })
  get({ params }: Input<typeof getBook>) {
    const book = this.books.find((entry) => entry.id === params.id)
    if (!book) throw new NotFoundException(`No book with id ${params.id}`)
    return book
  }

  // A guarded route gets the `security` requirement below, and 401 and 403 responses.
  @Post('', addBook)
  @UseGuards(TokenGuard)
  add({ body }: Input<typeof addBook>) {
    const book = { id: this.books.length + 1, ...body }
    this.books.push(book)
    return book
  }

  @Public()
  @Get('internal/stats')
  @ApiExcludeEndpoint()
  stats() {
    return { books: this.books.length }
  }
}

export const options = {
  controllers: [BookController],
  plugins: [
    openapi({
      info: { title: 'Library API', version: '1.0.0' },
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      security: [{ bearer: [] }],
      ui: 'docs', // Swagger UI at /docs; needs @hono/swagger-ui. The document is at /openapi.json.
    }),
  ],
} satisfies AppOptions

export const buildApp = () => createApp(options)

import { Controller, createApp, Get, type Input, NotFoundException, Post, Public } from 'hinojs'
import { auth, SignedIn } from 'hinojs/auth'
import { ApiExcludeEndpoint, ApiOperation, ApiResponse, openapi } from 'hinojs/openapi'
import { z } from 'zod'

const Product = z
  .object({ id: z.number().int(), name: z.string(), price: z.number() })
  .meta({ id: 'Product' })
const list = { query: z.object({ max: z.coerce.number().optional() }), response: z.array(Product) }
const one = { params: z.object({ id: z.coerce.number().int() }), response: Product }
const add = { body: z.object({ name: z.string().min(1), price: z.number().positive() }), response: Product }

@Controller('products')
class ProductController {
  private products = [{ id: 1, name: 'tea', price: 4 }]

  @Public()
  @Get('', list)
  list({ query }: Input<typeof list>) {
    return this.products.filter(({ price }) => query.max === undefined || price <= query.max)
  }
  @Public()
  @Get('internal/count')
  @ApiExcludeEndpoint()
  count() {
    return { count: this.products.length }
  }
  @Public()
  @Get(':id', one)
  @ApiOperation({ summary: 'One product' })
  @ApiResponse({ status: 404, description: 'No such product' })
  get({ params }: Input<typeof one>) {
    const product = this.products.find(({ id }) => id === params.id)
    if (!product) throw new NotFoundException('No such product')
    return product
  }
  @Post('', add)
  add({ body }: Input<typeof add>) {
    const product = { id: this.products.length + 1, ...body }
    this.products.push(product)
    return product
  }
}

export async function build() {
  return createApp({
    controllers: [ProductController],
    plugins: [
      auth<string>({
        authenticator: () => ({
          challenge: 'Bearer',
          authenticate: (c) => (c.req.header('authorization') === 'Bearer staff' ? 'staff' : null),
        }),
      }),
      openapi({
        info: { title: 'Catalogue', version: '2.1.0' },
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
        security: [{ bearer: [] }],
        public: true,
      }),
    ],
    guards: [SignedIn],
  })
}

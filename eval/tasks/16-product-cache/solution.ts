import {
  Controller,
  createApp,
  createToken,
  Get,
  HttpCode,
  Injectable,
  type Input,
  inject,
  NotFoundException,
  Put,
} from 'hinojs'
import { Cache, cache } from 'hinojs/cache'
import { z } from 'zod'

const Product = z.object({ id: z.number().int(), name: z.string(), category: z.string(), price: z.number() })
type Product = z.infer<typeof Product>
export interface Deps {
  find(id: number): Promise<Product | null>
  inCategory(category: string): Promise<Product[]>
  save(product: Product): Promise<void>
}
const Database = createToken<Deps>('Database')
const ttl = 60_000

@Injectable()
class Products {
  private database = inject(Database)
  private cache = inject(Cache)

  async get(id: number) {
    // null is kept, undefined would not be.
    const product = await this.cache.getOrSet(
      `product:${id}`,
      async () => (await this.database.find(id)) ?? null,
      { ttl },
    )
    if (!product) throw new NotFoundException('No such product')
    return product
  }
  inCategory(category: string) {
    return this.cache.getOrSet(`category:${category}`, () => this.database.inCategory(category), {
      ttl,
      tags: ['categories'],
    })
  }
  async save(product: Product) {
    await this.get(product.id)
    await this.database.save(product)
    // After the write, or an old value could be loaded in between and stay.
    await this.cache.delete(`product:${product.id}`)
    await this.cache.deleteTags('categories')
  }
}

const one = { params: z.object({ id: z.coerce.number().int() }) }
const search = { query: z.object({ category: z.string().min(1) }) }
const save = { ...one, body: Product.omit({ id: true }) }

@Controller('products')
class ProductController {
  private products = inject(Products)

  @Get('', search)
  search({ query }: Input<typeof search>) {
    return this.products.inCategory(query.category)
  }
  @Get(':id', one)
  get({ params }: Input<typeof one>) {
    return this.products.get(params.id)
  }
  @Put(':id', save)
  @HttpCode(204)
  async save({ params, body }: Input<typeof save>) {
    await this.products.save({ id: params.id, ...body })
  }
}

export async function build(deps: Deps) {
  return createApp({
    controllers: [ProductController],
    providers: [{ provide: Database, useValue: deps }],
    plugins: [cache()],
  })
}

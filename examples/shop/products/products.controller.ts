import { Controller, Get, type Input, inject, Patch, Post, Public } from 'hinojs'
import { pageOf, pageQuery } from 'hinojs/drizzle/zod'
import { z } from 'zod'
import { Permission } from '../access.js'
import { byId, price, text } from '../validation.js'
import { ProductService } from './products.service.js'

const Product = z.object({
  id: z.number(),
  sku: z.string(),
  name: z.string(),
  description: z.string(),
  price: z.number().describe('In cents'),
  available: z.boolean(),
  photo: z.string().nullable().describe('The path of its photo'),
})
type Row = { stock: number; photo: string | null } & Omit<z.infer<typeof Product>, 'available' | 'photo'>

/** What the public sees: not how many are left, and not the key of the file. */
const shown = ({ stock, photo, ...product }: Row): z.infer<typeof Product> => ({
  ...product,
  available: stock > 0,
  photo: photo && `/products/${product.id}/photo`,
})

const fields = { name: text(200).min(1), description: text(5000), price }
const list = { query: pageQuery({ default: 20, max: 100 }), response: pageOf(Product) }
const show = { ...byId, response: Product }
const add = {
  body: z.object({
    ...fields,
    description: fields.description.default(''),
    sku: z.string().regex(/^[A-Z0-9-]{1,40}$/),
    stock: z.number().int().min(0).max(1_000_000).default(0),
  }),
  response: Product,
}
const change = {
  ...byId,
  body: z
    .object(fields)
    .partial()
    .refine((body) => Object.keys(body).length > 0, 'Nothing to change'),
  response: Product,
}
const restock = {
  ...byId,
  body: z.object({ quantity: z.number().int().min(1).max(100_000) }),
  response: z.object({ stock: z.number() }),
}

@Controller('products')
export class ProductController {
  private products = inject(ProductService)

  @Public()
  @Get('', list)
  async list({ query }: Input<typeof list>) {
    const page = await this.products.list(query)
    return { ...page, items: page.items.map(shown) }
  }

  @Public()
  @Get(':id', show)
  async show({ params }: Input<typeof show>) {
    return shown(await this.products.show(params.id))
  }

  @Permission('product', 'manage')
  @Post('', add)
  async add({ body }: Input<typeof add>) {
    return shown(await this.products.add(body))
  }

  @Permission('product', 'manage')
  @Patch(':id', change)
  async change({ params, body }: Input<typeof change>) {
    return shown(await this.products.change(params.id, body))
  }

  @Permission('product', 'manage')
  @Post(':id/restock', restock)
  restock({ params, body }: Input<typeof restock>) {
    return this.products.restock(params.id, body.quantity)
  }
}

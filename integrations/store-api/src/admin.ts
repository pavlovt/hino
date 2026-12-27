// What an admin changes and reads. These services do not ask who the caller is: whoever calls them does.
import { randomUUID } from 'node:crypto'
import { Injectable, inject, NotFoundException } from 'hinojs'
import { z } from 'zod'
import {
  Categories,
  type Photo,
  Photos,
  type Product,
  ProductCards,
  type Variant,
  Variants,
} from './catalogue.js'
import { Repository } from './database.js'
import { check, conflict, invalid, isId } from './errors.js'
import type { Page } from './page.js'
import { PhotoFiles, pictureOf } from './photo-files.js'
import { Stock } from './stock.js'

/** `Product.variants` in list-sizes.ts. */
export const MAX_VARIANTS = 20
/** `Product.photos` in list-sizes.ts. */
export const MAX_PHOTOS = 8
const MAX_NUMBER = 100_000_000

const text = (what: string, max: number) =>
  z.string({ error: what }).trim().min(1, what).max(max, `${max} characters at most`)
const fields = {
  name: text('Give the product a name', 200),
  slug: text('Give the product a slug', 200).regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Small letters, digits and single hyphens only',
  ),
  description: z.string({ error: 'It cannot be null' }).trim().max(10_000, '10000 characters at most'),
  badge: z
    .string()
    .trim()
    .max(30, '30 characters at most')
    .nullable()
    .transform((value) => value || null),
  categoryId: z.string({ error: 'Choose a category' }),
  published: z.boolean({ error: 'It cannot be null' }),
}

const VariantInput = z.object({
  id: z.string().nullish(),
  sku: text('Give the variant a SKU', 60),
  price: z.number().int().min(0, 'It cannot be negative').max(MAX_NUMBER, 'Too much'),
  options: z
    .array(z.object({ name: text('Name the option', 40), value: text('Give the option a value', 40) }))
    .max(3, '3 options at most')
    .refine(
      (options) => new Set(options.map(({ name }) => name)).size === options.length,
      'Two options have one name',
    )
    .default([]),
})
const VariantInputs = z.array(VariantInput).max(MAX_VARIANTS, `${MAX_VARIANTS} variants at most`)

const ProductInput = z.object({
  ...fields,
  description: fields.description.default(''),
  badge: fields.badge.default(null),
  published: fields.published.default(false),
  variants: VariantInputs.min(1, 'One variant at least'),
})
const ProductChanges = z.object(fields).partial()
const Alt = z.string().trim().min(1, 'Say what the photo shows').max(200, '200 characters at most')
const StockChanges = z
  .array(z.object({ variantId: z.string(), by: z.number().int().min(-MAX_NUMBER).max(MAX_NUMBER) }))
  .max(50, '50 changes at most')

@Injectable()
export class AdminService extends Repository('products') {
  private categories = inject(Categories)
  private variants = inject(Variants)
  private photos = inject(Photos)
  private cards = inject(ProductCards)
  private stock = inject(Stock)
  private files = inject(PhotoFiles)

  /** The products with the least stock first, over all of their variants. Also those not published. */
  products(args: Parameters<ProductCards['stocked']>[0]): Promise<Page<Product>> {
    return this.cards.stocked(args)
  }

  async product(id: string): Promise<Product | undefined> {
    return isId(id) ? (await this.cards.byIds([id]))[0] : undefined
  }

  async createProduct(input: z.input<typeof ProductInput>): Promise<Product> {
    const { variants, ...values } = check(ProductInput, input, 'input')
    if (variants.some(({ id }) => id != null)) {
      throw invalid({ path: 'input.variants', message: 'A new product has new variants only' })
    }
    return this.transaction(async () => {
      await this.checkCategory(values.categoryId, 'input')
      const { id } = await this.insert(values)
      await this.variants.insertMany(variants.map(({ id: _, ...variant }) => ({ ...variant, productId: id })))
      return this.whole(id)
    })
  }

  /** What is left out, or undefined, stays as it is. */
  async updateProduct(id: string, changes: z.input<typeof ProductChanges>): Promise<Product> {
    const values = check(ProductChanges, changes, 'changes')
    const patch = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined))
    if (values.categoryId !== undefined) await this.checkCategory(values.categoryId, 'changes')
    if (isId(id) && Object.keys(patch).length > 0) await this.update(id, patch)
    return this.whole(id)
  }

  /** Changes the variants that have an id and adds the others. Those that are not named stay. */
  async saveVariants(productId: string, input: z.input<typeof VariantInput>[]): Promise<Product> {
    const wanted = check(VariantInputs, input, 'variants')
    return this.transaction(async () => {
      // The lock is for the count: two that add at once cannot pass the most together.
      if (!isId(productId) || !(await this.findById(productId, { lock: 'update' }))) {
        throw new NotFoundException('No such product')
      }
      const known = new Set((await this.variants.findMany({ where: { productId } })).map(({ id }) => id))
      const added = wanted.filter(({ id }) => id == null)
      if (known.size + added.length > MAX_VARIANTS) {
        throw invalid({ path: 'variants', message: `A product has ${MAX_VARIANTS} variants at most` })
      }
      for (const { id, ...values } of wanted) {
        if (id == null) await this.variants.insert({ ...values, productId })
        else if (known.has(id)) await this.variants.update(id, values)
        else throw new NotFoundException('No such variant')
      }
      return this.whole(productId)
    })
  }

  /** All of the changes or none. The variants come back in the order of the changes. */
  async changeStock(input: { variantId: string; by: number }[]): Promise<Variant[]> {
    const changes = check(StockChanges, input, 'changes')
    if (!changes.every(({ variantId }) => isId(variantId))) throw new NotFoundException('No such variant')
    return this.transaction(async () => {
      const { changed, short } = await this.stock.change(changes)
      if (short.length > 0) {
        const there = await this.variants.count({ id: { in: short } })
        if (there < short.length) throw new NotFoundException('No such variant')
        throw conflict('NOT_ENOUGH', 'There are not that many in stock')
      }
      return changes.map(({ variantId }) => changed.get(variantId)!)
    })
  }

  /** Adds a photo at the end of the list. The type and the size come from the content of the file. */
  async addPhoto(productId: string, alt: string, content: Uint8Array): Promise<Photo> {
    const text = check(Alt, alt, 'alt')
    const picture = pictureOf(content)
    if (!picture) throw invalid({ path: 'photo', message: 'Choose a PNG or a JPEG picture' })
    const { type, width, height } = picture
    const id = randomUUID()
    await this.files.put(id, content, type)
    try {
      return await this.transaction(async () => {
        // The lock is for the count, as in `saveVariants`.
        if (!isId(productId) || !(await this.findById(productId, { lock: 'update' }))) {
          throw new NotFoundException('No such product')
        }
        if ((await this.photos.count({ productId })) >= MAX_PHOTOS) {
          throw conflict('TOO_MANY_PHOTOS', `A product has ${MAX_PHOTOS} photos at most`)
        }
        return this.photos.insert({ id, productId, url: this.files.url(id), alt: text, width, height })
      })
    } catch (error) {
      await this.files.delete(id)
      throw error
    }
  }

  /** Removes the row, and then the file. A photo of the seed has none, and that is no error. */
  async removePhoto(id: string): Promise<Product> {
    const photo = isId(id) ? await this.photos.delete(id) : undefined
    if (!photo) throw new NotFoundException('No such photo')
    await this.files.delete(photo.id)
    return this.whole(photo.productId)
  }

  private async whole(id: string): Promise<Product> {
    const product = await this.product(id)
    if (!product) throw new NotFoundException('No such product')
    return product
  }

  private async checkCategory(id: string, argument: string) {
    if (isId(id) && (await this.categories.exists({ id }))) return
    throw invalid({ path: `${argument}.categoryId`, message: 'There is no such category' })
  }
}

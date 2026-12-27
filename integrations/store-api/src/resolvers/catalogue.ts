import type { Context } from 'hono'
import { App, inject, Public, Roles, UseGuards } from 'hinojs'
import { RolesGuard } from 'hinojs/auth'
import { Query, ResolveField, Resolver } from 'hinojs/graphql'
import {
  CatalogueService,
  type Category,
  type Product,
  type ProductArgs,
  type Variant,
} from '../catalogue.js'
import { Caller } from '../caller.js'
import { CURRENCY } from '../config.js'
import type { PageArgs } from '../page.js'
import { type Review, ReviewService } from '../reviews.js'
import { Rows } from '../rows.js'

@Resolver()
export class CatalogueResolvers {
  private catalogue = inject(CatalogueService)

  @Query()
  @Public()
  currency() {
    return CURRENCY
  }

  @Query()
  @Public()
  categories() {
    return this.catalogue.topCategories()
  }

  @Query()
  @Public()
  category({ slug }: { slug: string }) {
    return this.catalogue.category(slug)
  }

  @Query()
  @Public()
  products(args: ProductArgs) {
    return this.catalogue.products(args)
  }

  @Query()
  @Public()
  product({ slug }: { slug: string }) {
    return this.catalogue.product(slug)
  }

  /** `__typename` tells GraphQL which type of the union each one is. */
  @Query()
  @Public()
  async suggestions({ text, first }: { text: string; first: number }) {
    return (await this.catalogue.suggestions(text, first)).map((found) =>
      found.kind === 'category'
        ? { __typename: 'Category', ...found.category }
        : { __typename: 'Product', ...found.product },
    )
  }
}

@Resolver('Category')
export class CategoryResolvers {
  private app = inject(App)

  @ResolveField()
  parent({ parentId }: Category, _args: unknown, c: Context) {
    return parentId === null ? null : this.app.resolve(Rows, c).categories.get(parentId)
  }

  @ResolveField()
  async children({ id }: Category, _args: unknown, c: Context) {
    return (await this.app.resolve(Rows, c).children.get(id)) ?? []
  }

  @ResolveField()
  products({ id }: Category, args: ProductArgs, c: Context) {
    return this.app.resolve(Rows, c).pageOf(id, args)
  }
}

@Resolver('Product')
export class ProductResolvers {
  private app = inject(App)
  private catalogue = inject(CatalogueService)
  private reviewed = inject(ReviewService)
  private caller = inject(Caller)

  /** Asked from the service each time, and by no loader: the answer is for this caller only. */
  @ResolveField()
  async viewerCanReview({ id }: Product, _args: unknown, c: Context) {
    const userId = await this.caller.userId(c)
    return userId === undefined ? false : this.reviewed.canAdd(userId, id)
  }

  @ResolveField()
  category({ categoryId }: Product, _args: unknown, c: Context) {
    return this.app.resolve(Rows, c).categories.get(categoryId)
  }

  @ResolveField()
  async photo({ id }: Product, _args: unknown, c: Context) {
    return (await this.app.resolve(Rows, c).photos.get(id))?.[0]
  }

  @ResolveField()
  async photos({ id }: Product, _args: unknown, c: Context) {
    return (await this.app.resolve(Rows, c).photos.get(id)) ?? []
  }

  @ResolveField()
  async variants({ id }: Product, _args: unknown, c: Context) {
    return (await this.app.resolve(Rows, c).variants.get(id)) ?? []
  }

  /** One query for each product, as `related` is: no page asks for them in a list of products. */
  @ResolveField()
  reviews({ id }: Product, args: PageArgs & { minRating: number }) {
    return this.reviewed.ofProduct(id, args)
  }

  @ResolveField()
  related(product: Product, { first }: { first: number }) {
    return this.catalogue.related(product, first)
  }
}

@Resolver('Variant')
export class VariantResolvers {
  private app = inject(App)

  @ResolveField()
  product({ productId }: Variant, _args: unknown, c: Context) {
    return this.app.resolve(Rows, c).products.get(productId)
  }

  @ResolveField()
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  supplierPrice({ supplierPrice }: Variant) {
    return supplierPrice
  }
}

@Resolver('Review')
export class ReviewResolvers {
  private app = inject(App)

  @ResolveField()
  product({ productId }: Review, _args: unknown, c: Context) {
    return this.app.resolve(Rows, c).products.get(productId)
  }

  @ResolveField()
  author({ authorId }: Review, _args: unknown, c: Context) {
    return authorId === null ? null : this.app.resolve(Rows, c).reviewers.get(authorId)
  }
}

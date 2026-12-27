// What is read for each row of a list. Each loader reads for all of them with one query.
import { Injectable, inject, Scope } from 'hinojs'
import { Loader } from 'hinojs/loader'
import {
  CatalogueService,
  type Category,
  type Photo,
  type Product,
  type ProductArgs,
  ProductCards,
  type Variant,
} from './catalogue.js'
import type { Page } from './page.js'
import { type Reviewer, ReviewService } from './reviews.js'

const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((row) => [row.id, row]))

/** Also a product that is not published: whoever asks decides who may see it. */
@Injectable({ scope: Scope.REQUEST })
class ProductLoader extends Loader<string, Product> {
  private cards = inject(ProductCards)
  protected load = async (ids: readonly string[]) => byId(await this.cards.byIds(ids))
}

@Injectable({ scope: Scope.REQUEST })
class CategoryLoader extends Loader<string, Category> {
  private catalogue = inject(CatalogueService)
  protected load = async (ids: readonly string[]) => byId(await this.catalogue.categoriesByIds(ids))
}

@Injectable({ scope: Scope.REQUEST })
class ChildrenLoader extends Loader<string, Category[]> {
  private catalogue = inject(CatalogueService)
  protected load = (ids: readonly string[]) => this.catalogue.childrenOf(ids)
}

@Injectable({ scope: Scope.REQUEST })
class PhotosLoader extends Loader<string, Photo[]> {
  private catalogue = inject(CatalogueService)
  protected load = (ids: readonly string[]) => this.catalogue.photosOf(ids)
}

@Injectable({ scope: Scope.REQUEST })
class VariantsLoader extends Loader<string, Variant[]> {
  private catalogue = inject(CatalogueService)
  protected load = (ids: readonly string[]) => this.catalogue.variantsOf(ids)
}

@Injectable({ scope: Scope.REQUEST })
class ReviewerLoader extends Loader<string, Reviewer> {
  private reviews = inject(ReviewService)
  protected load = async (ids: readonly string[]) => byId(await this.reviews.reviewersByIds(ids))
}

/**
 * `Category.products` has arguments, so the key holds them as text beside the id. The categories with the same
 * arguments are read together. GraphQL gives the arguments in the order of the schema, so equal ones are equal
 * as text.
 */
@Injectable({ scope: Scope.REQUEST })
class CategoryPageLoader extends Loader<string, Page<Product>> {
  private catalogue = inject(CatalogueService)

  protected async load(keys: readonly string[]) {
    const groups = new Map<string, string[]>()
    for (const key of keys) {
      const [id, args] = JSON.parse(key) as [string, ProductArgs]
      const text = JSON.stringify(args)
      groups.set(text, [...(groups.get(text) ?? []), id])
    }
    const pages = new Map<string, Page<Product>>()
    await Promise.all(
      [...groups].map(async ([text, ids]) => {
        const args = JSON.parse(text) as ProductArgs
        for (const [id, page] of await this.catalogue.productsOf(ids, args)) {
          pages.set(CategoryPageLoader.key(id, args), page)
        }
      }),
    )
    return pages
  }

  static key = (id: string, args: ProductArgs) => JSON.stringify([id, args])
}

/** All of the loaders of one request: `app.resolve(Rows, c)`. */
@Injectable({ scope: Scope.REQUEST })
export class Rows {
  private pages = inject(CategoryPageLoader)
  readonly products = inject(ProductLoader)
  readonly categories = inject(CategoryLoader)
  readonly children = inject(ChildrenLoader)
  readonly photos = inject(PhotosLoader)
  readonly variants = inject(VariantsLoader)
  readonly reviewers = inject(ReviewerLoader)

  async pageOf(categoryId: string, args: ProductArgs): Promise<Page<Product>> {
    return (await this.pages.get(CategoryPageLoader.key(categoryId, args)))!
  }

  /**
   * Call it after a write. One operation can have several mutations, and the answer of the second must not
   * show what the first one read: see FOUND.md, "Several mutations in one operation".
   */
  forget() {
    const { pages, products, categories, children, photos, variants, reviewers } = this
    for (const loader of [pages, products, categories, children, photos, variants, reviewers]) loader.clear()
  }
}

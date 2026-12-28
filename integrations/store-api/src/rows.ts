// What is read for each row of a list. Each loader reads for all of them with one query.
import { Injectable, inject, Scope } from 'hinojs'
import { defineLoader } from 'hinojs/loader'
import { CatalogueService, type Product, type ProductArgs, ProductCards } from './catalogue.js'
import { groupBy, type Page } from './page.js'
import { ReviewService } from './reviews.js'

const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((row) => [row.id, row]))

/** Also a product that is not published: whoever asks decides who may see it. */
const ProductLoader = defineLoader(
  async (ids: readonly string[]) => byId(await inject(ProductCards).byIds(ids)),
  { name: 'ProductLoader' },
)

const CategoryLoader = defineLoader(
  async (ids: readonly string[]) => byId(await inject(CatalogueService).categoriesByIds(ids)),
  { name: 'CategoryLoader' },
)

const ChildrenLoader = defineLoader(
  (ids: readonly string[]) => inject(CatalogueService).childrenOf(ids),
  { name: 'ChildrenLoader' },
)

const PhotosLoader = defineLoader(
  (ids: readonly string[]) => inject(CatalogueService).photosOf(ids),
  { name: 'PhotosLoader' },
)

const VariantsLoader = defineLoader(
  (ids: readonly string[]) => inject(CatalogueService).variantsOf(ids),
  { name: 'VariantsLoader' },
)

const ReviewerLoader = defineLoader(
  async (ids: readonly string[]) => byId(await inject(ReviewService).reviewersByIds(ids)),
  { name: 'ReviewerLoader' },
)

/**
 * `Category.products` has arguments, so a key is the id and the arguments. The categories with the same
 * arguments are read together. GraphQL gives the arguments in the order of the schema, so equal ones are equal
 * as text.
 */
const CategoryPageLoader = defineLoader(
  async (keys: readonly { id: string; args: ProductArgs }[]) => {
    const catalogue = inject(CatalogueService)
    const pages = new Map<(typeof keys)[number], Page<Product>>()
    await Promise.all(
      [...groupBy(keys, ({ args }) => JSON.stringify(args)).values()].map(async (same) => {
        const ids = same.map(({ id }) => id)
        const found = await catalogue.productsOf(ids, same[0]!.args)
        for (const key of same) pages.set(key, found.get(key.id)!)
      }),
    )
    return pages
  },
  { key: ({ id, args }) => JSON.stringify([id, args]), name: 'CategoryPageLoader' },
)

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
    return (await this.pages.get({ id: categoryId, args }))!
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

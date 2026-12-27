// What everybody may see: the categories, the products and the search.
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getColumns,
  gte,
  ilike,
  inArray,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'
import { alias, unionAll } from 'drizzle-orm/pg-core'
import { Injectable, inject } from 'hinojs'
import { Database, Repository } from './database.js'
import { isId } from './errors.js'
import {
  after,
  checkFirst,
  containing,
  cut,
  groupBy,
  type Order,
  type Page,
  type PageArgs,
  page,
} from './page.js'
import { categories, type photos, products, reviews, variants } from './schema.js'

export type Category = typeof categories.$inferSelect
export type Variant = typeof variants.$inferSelect
export type Photo = typeof photos.$inferSelect
/** A product with what its card shows of its variants and its reviews. */
export type Product = typeof products.$inferSelect & {
  priceFrom: number
  inStock: boolean
  rating: number | null
  reviewCount: number
}

export type ProductSort = 'NEWEST' | 'PRICE_UP' | 'PRICE_DOWN' | 'RATING'
export interface ProductFilter {
  text?: string | null | undefined
  minPrice?: number | null | undefined
  maxPrice?: number | null | undefined
  minRating?: number | null | undefined
  inStock?: boolean | null | undefined
}
export interface ProductArgs extends PageArgs {
  filter?: ProductFilter | null | undefined
  sort: ProductSort
}
export type Suggestion = { kind: 'category'; category: Category } | { kind: 'product'; product: Product }

type StockedProduct = Product & { stock: number }

const orders: Record<ProductSort, Order<Product>> = {
  NEWEST: { name: 'NEWEST', direction: 'desc', type: 'timestamptz', value: ({ createdAt }) => createdAt },
  PRICE_UP: { name: 'PRICE_UP', direction: 'asc', type: 'float8', value: ({ priceFrom }) => priceFrom },
  PRICE_DOWN: { name: 'PRICE_DOWN', direction: 'desc', type: 'float8', value: ({ priceFrom }) => priceFrom },
  // A product without a review comes after those with one.
  RATING: { name: 'RATING', direction: 'desc', type: 'float8', value: ({ rating }) => rating ?? 0 },
}
const leastStock: Order<StockedProduct> = {
  name: 'STOCK',
  direction: 'asc',
  type: 'float8',
  value: ({ stock }) => stock,
}

/**
 * The products with the sums of their variants and reviews. The sums are counted in each query and not
 * kept in the table, so they are never out of date.
 */
@Injectable()
export class ProductCards {
  private database = inject(Database)

  /** The parts of a query on products. They are made anew for each, since `db` can be a transaction. */
  private parts() {
    const { db } = this.database
    const sold = db
      .select({
        priceFrom: sql<number>`coalesce(min(${variants.price}), 0)::int`.as('price_from'),
        stock: sql<number>`coalesce(sum(${variants.stock}), 0)::int`.as('stock'),
      })
      .from(variants)
      .where(eq(variants.productId, products.id))
      .as('sold')
    const marks = db
      .select({
        // Rounded, so that the number in a cursor is the one that PostgreSQL compares with.
        rating: sql<number | null>`round(avg(${reviews.rating}), 2)::float8`.as('rating'),
        reviewCount: sql<number>`count(*)::int`.as('review_count'),
      })
      .from(reviews)
      .where(eq(reviews.productId, products.id))
      .as('marks')
    const by: Record<string, SQL> = {
      NEWEST: sql`${products.createdAt}`,
      PRICE_UP: sql`${sold.priceFrom}`,
      PRICE_DOWN: sql`${sold.priceFrom}`,
      RATING: sql`coalesce(${marks.rating}, 0)`,
      STOCK: sql`${sold.stock}`,
    }
    const fields = {
      ...getColumns(products),
      priceFrom: sold.priceFrom,
      stock: sold.stock,
      inStock: sql<boolean>`${sold.stock} > 0`.as('in_stock'),
      rating: marks.rating,
      reviewCount: marks.reviewCount,
    }
    const select = (where: SQL | undefined) =>
      db
        .select(fields)
        .from(products)
        .innerJoinLateral(sold, sql`true`)
        .innerJoinLateral(marks, sql`true`)
        .where(where)
    const total = async (where: SQL | undefined) => {
      const [row] = await db
        .select({ total: count() })
        .from(products)
        .innerJoinLateral(sold, sql`true`)
        .innerJoinLateral(marks, sql`true`)
        .where(where)
      return row!.total
    }
    return { db, sold, marks, by, fields, select, total }
  }

  /** The filter of the catalogue, which shows published products only. */
  private wanted(filter: ProductFilter | null | undefined, category?: string) {
    const { sold, marks } = this.parts()
    const { text, minPrice, maxPrice, minRating, inStock } = filter ?? {}
    return and(
      eq(products.published, true),
      category === undefined ? undefined : inCategory(category),
      ...wordsIn(text),
      minPrice == null ? undefined : gte(sold.priceFrom, minPrice),
      maxPrice == null ? undefined : lte(sold.priceFrom, maxPrice),
      minRating == null ? undefined : gte(marks.rating, minRating),
      inStock ? sql`${sold.stock} > 0` : undefined,
    )
  }

  private ordered(where: SQL | undefined, order: Order<never>, limit: number) {
    const { select, by } = this.parts()
    const direction = order.direction === 'asc' ? asc : desc
    return select(where).orderBy(direction(by[order.name]!), direction(products.id)).limit(limit)
  }

  page(args: ProductArgs): Promise<Page<Product>> {
    const order = orders[args.sort]
    const where = this.wanted(args.filter)
    const { by, total } = this.parts()
    return page(
      args,
      order,
      async (behind, limit) => this.ordered(and(where, behind(by[order.name]!, products.id)), order, limit),
      () => total(where),
    )
  }

  /** The same page of each of these categories, in one query. */
  async pagesOf(categoryIds: readonly string[], args: ProductArgs): Promise<Map<string, Page<Product>>> {
    checkFirst(args.first)
    const order = orders[args.sort]
    const behind = after(args.after, order)
    const { db, by, fields, total } = this.parts()
    const ids = [...new Set(categoryIds)]
    const direction = order.direction === 'asc' ? asc : desc
    const { sold, marks } = this.parts()
    const parts = ids.map((id) =>
      db
        .select({
          ...fields,
          root: sql<string>`${id}::text`.as('root'),
          place:
            sql<number>`row_number() over (order by ${direction(by[order.name]!)}, ${direction(products.id)})::int`.as(
              'place',
            ),
        })
        .from(products)
        .innerJoinLateral(sold, sql`true`)
        .innerJoinLateral(marks, sql`true`)
        .where(and(this.wanted(args.filter, id), behind(by[order.name]!, products.id)))
        .orderBy(direction(by[order.name]!), direction(products.id))
        .limit(args.first + 1),
    )
    const [first, second, ...more] = parts
    const rows =
      args.first === 0 || !first ? [] : second ? await unionAll(first, second, ...more) : await first
    // PostgreSQL promises no order for a union.
    const found = groupBy(
      rows.sort((a, b) => a.place - b.place),
      ({ root }) => root,
    )
    return new Map(
      ids.map((id) => {
        const items = (found.get(id) ?? []).map(({ root, place, ...product }) => product)
        return [id, cut(items, args.first, order, () => total(this.wanted(args.filter, id)))]
      }),
    )
  }

  /** Also those that are not published: the caller decides who may see them. */
  async byIds(ids: readonly string[]): Promise<Product[]> {
    if (ids.length === 0) return []
    return this.parts().select(inArray(products.id, [...new Set(ids)]))
  }

  async bySlug(slug: string): Promise<Product | undefined> {
    const [product] = await this.parts().select(and(eq(products.slug, slug), eq(products.published, true)))
    return product
  }

  async related(product: { id: string; categoryId: string }, first: number): Promise<Product[]> {
    checkFirst(first)
    const where = and(
      eq(products.published, true),
      eq(products.categoryId, product.categoryId),
      ne(products.id, product.id),
    )
    return this.ordered(where, orders.RATING as Order<never>, first).execute()
  }

  matching(text: string, first: number): Promise<Product[]> {
    const { select } = this.parts()
    return select(and(eq(products.published, true), ...wordsIn(text, false)))
      .orderBy(asc(products.name), asc(products.id))
      .limit(first)
      .execute()
  }

  /** For an admin: every product, the ones with the least stock over all variants first. */
  stocked(
    args: PageArgs & {
      text?: string | null | undefined
      maxStock?: number | null | undefined
      published?: boolean | null | undefined
    },
  ): Promise<Page<Product>> {
    const { sold, by, total, db } = this.parts()
    const { text, maxStock, published } = args
    const bySku =
      text &&
      exists(
        db
          .select({ id: variants.id })
          .from(variants)
          .where(and(eq(variants.productId, products.id), ilike(variants.sku, containing(text.trim())))),
      )
    const where = and(
      text ? or(and(...wordsIn(text)), bySku || undefined) : undefined,
      maxStock == null ? undefined : lte(sold.stock, maxStock),
      published == null ? undefined : eq(products.published, published),
    )
    return page<StockedProduct>(
      args,
      leastStock,
      async (behind, limit) =>
        this.ordered(and(where, behind(by.STOCK!, products.id)), leastStock as Order<never>, limit),
      () => total(where),
    )
  }
}

/** Every word is in the name or in the description. Ten words count, so that nobody sends a thousand. */
const wordsIn = (text: string | null | undefined, description = true) =>
  (text ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 10)
    .map((word) =>
      or(
        ilike(products.name, containing(word)),
        description ? ilike(products.description, containing(word)) : undefined,
      ),
    )

/** The products of the category and of all that are under it. */
const inCategory = (id: string) => {
  const child = alias(categories, 'child')
  return sql`${products.categoryId} in (
    with recursive tree(id) as (
      select ${id}::uuid
      union select ${child.id} from ${categories} as child join tree on ${child.parentId} = tree.id
    ) select id from tree)`
}

@Injectable()
export class Categories extends Repository('categories') {}
@Injectable()
export class Variants extends Repository('variants') {}
@Injectable()
export class Photos extends Repository('photos') {}

const inOrder = { position: 'asc', name: 'asc' } as const

@Injectable()
export class CatalogueService {
  private categories = inject(Categories)
  private variants = inject(Variants)
  private photos = inject(Photos)
  private cards = inject(ProductCards)

  /** The categories at the top. */
  topCategories(): Promise<Category[]> {
    return this.categories.findMany({ where: { parentId: { isNull: true } }, orderBy: inOrder })
  }

  category(slug: string): Promise<Category | undefined> {
    return this.categories.findFirst({ where: { slug } })
  }

  categoriesByIds(ids: readonly string[]): Promise<Category[]> {
    return this.categories.findMany({ where: { id: { in: [...ids] } } })
  }

  async childrenOf(ids: readonly string[]): Promise<Map<string, Category[]>> {
    const rows = await this.categories.findMany({ where: { parentId: { in: [...ids] } }, orderBy: inOrder })
    return groupBy(rows, ({ parentId }) => parentId!)
  }

  products(args: ProductArgs): Promise<Page<Product>> {
    return this.cards.page(args)
  }

  /** `Category.products` for many categories in one query. */
  productsOf(categoryIds: readonly string[], args: ProductArgs): Promise<Map<string, Page<Product>>> {
    return this.cards.pagesOf(categoryIds, args)
  }

  /** Undefined also for one that is not published. */
  product(slug: string): Promise<Product | undefined> {
    return this.cards.bySlug(slug)
  }

  /** What an order or a cart points to. One that is not published is left out. */
  async productsByIds(ids: readonly string[]): Promise<Product[]> {
    return (await this.cards.byIds(ids)).filter(({ published }) => published)
  }

  async variantsOf(productIds: readonly string[]): Promise<Map<string, Variant[]>> {
    const rows = await this.variants.findMany({
      where: { productId: { in: [...productIds] } },
      orderBy: { added: 'asc' },
    })
    return groupBy(rows, ({ productId }) => productId)
  }

  /** The first of each list is `Product.photo`. */
  async photosOf(productIds: readonly string[]): Promise<Map<string, Photo[]>> {
    const rows = await this.photos.findMany({
      where: { productId: { in: [...productIds] } },
      orderBy: { added: 'asc' },
    })
    return groupBy(rows, ({ productId }) => productId)
  }

  /** Other products of its category, the best rated first. */
  async related(product: { id: string; categoryId: string }, first: number): Promise<Product[]> {
    return this.cards.related(product, first)
  }

  /** Categories first, then products, by a part of the name. */
  async suggestions(text: string, first: number): Promise<Suggestion[]> {
    checkFirst(first)
    const typed = text.trim()
    if (typed === '' || first === 0) return []
    const found = await this.categories.findMany({
      where: { name: { ilike: containing(typed) } },
      orderBy: { name: 'asc' },
      limit: first,
    })
    const left = first - found.length
    const products = left > 0 ? await this.cards.matching(typed, left) : []
    return [
      ...found.map((category) => ({ kind: 'category' as const, category })),
      ...products.map((product) => ({ kind: 'product' as const, product })),
    ]
  }

  async exists(productId: string): Promise<boolean> {
    return isId(productId) && (await this.productsByIds([productId])).length > 0
  }
}

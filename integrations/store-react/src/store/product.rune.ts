import { $state } from '@re-runes/react';
import { resource, type Resource } from '@re-runes/react/reactivity';
import type { ResultOf } from 'gql.tada';
import { gql } from '../client';
import { ProductDetails, ProductReviews, StockChanged } from 'store-documents/catalogue';
import { products, visitor } from './groups';
import type { Router } from './router.rune';

export const STARS = [5, 4, 3, 2] as const;

/** The product that the address names, with its reviews and its stock. */
export class Product {
  router: Router;
  details: Resource<ResultOf<typeof ProductDetails>>;
  // The first reviews come with the product. Older ones, or those of some stars, are asked for alone.
  reviews: Resource<ResultOf<typeof ProductReviews>>;
  /** The newest event of the subscription. */
  stock = $state.raw<{ productId: string; variants: NonNullable<ResultOf<typeof StockChanged>['stockChanged']> } | undefined>();

  constructor(router: Router) {
    this.router = $state.raw(router);
    this.details = $state.raw(
      resource(
        () => {
          const slug = this.router.match('/products/');
          return slug === undefined ? undefined : { slug };
        },
        (variables, { signal }) => gql.send(ProductDetails, variables, { signal }),
        // `viewer` and `viewerCanReview` are in it, so it belongs to the visitor too.
        { staleTime: 30_000, name: 'product', groups: [products, visitor] },
      ),
    );
    this.reviews = $state.raw(
      resource(
        () => {
          const slug = this.router.match('/products/');
          const { after, stars } = this.chosenReviews();
          if (slug === undefined || (after === undefined && stars === undefined)) return undefined;
          return { slug, ...(after !== undefined && { after }), ...(stars !== undefined && { minRating: stars }) };
        },
        (variables, { signal }) => gql.send(ProductReviews, variables, { signal }),
        { staleTime: 30_000, name: 'reviews' },
      ),
    );
  }

  /** What the address says of the reviews: `?stars=4&after=...`. */
  chosenReviews() {
    const params = this.router.url.searchParams;
    return { after: params.get('after') ?? undefined, stars: STARS.find((n) => String(n) === params.get('stars')) };
  }

  /** Follows the stock of a product until the function that it returns is called. For an effect of the page. */
  watchStock(productId: string) {
    // An event of the last visit is older than what the page asks for now.
    this.stock = undefined;
    const controller = new AbortController();
    void this.#listen(productId, controller.signal);
    return () => controller.abort();
  }

  async #listen(productId: string, signal: AbortSignal) {
    try {
      for await (const { stockChanged } of gql.listen(StockChanged, { productId }, { signal })) {
        if (stockChanged) this.stock = { productId, variants: stockChanged };
      }
    } catch {
      // The page was left, or the store ended the stream. The stock is then as old as the page, and the cart checks it.
    }
  }

  /**
   * Writes the newest stock into the product. For an effect, which runs again when a request ends: its answer may have
   * been read before the event. `update()` lets a request that is running finish, and does not count the rest of the
   * product as fresh.
   */
  applyStock() {
    const { stock, details } = this;
    if (!stock || details.current?.product?.id !== stock.productId) return;
    const left = new Map(stock.variants.map((variant) => [variant.id, variant.stock]));
    details.update((current) => {
      const { product } = current;
      if (!product?.variants.some(({ id, stock }) => (left.get(id) ?? stock) !== stock)) return current;
      const variants = product.variants.map((variant) => ({ ...variant, stock: left.get(variant.id) ?? variant.stock }));
      // What the store says of the product is read anew for each event.
      const inStock = stock.variants[0]?.product.inStock ?? product.inStock;
      return { ...current, product: { ...product, variants, inStock } };
    });
  }
}

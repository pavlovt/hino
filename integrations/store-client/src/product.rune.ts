import { $state } from '@re-runes/core/runes';
import { resource, type Resource } from '@re-runes/core/runes/reactivity';
import type { ResultOf } from 'gql.tada';
import { gql } from './client';
import { ProductDetails, ProductReviews } from 'store-documents/catalogue';
import { products, visitor } from './groups';
import { LiveStock } from './live-stock.rune';
import type { Router } from './router.rune';
import type { Session } from './session.rune';

export const STARS = [5, 4, 3, 2] as const;

/** The product that the address names, with its reviews and its stock. */
export class Product {
  router: Router;
  details: Resource<ResultOf<typeof ProductDetails>>;
  // The first reviews come with the product. Older ones, or those of some stars, are asked for alone.
  reviews: Resource<ResultOf<typeof ProductReviews>>;
  stock = $state.raw(new LiveStock());

  constructor(router: Router, session: Session) {
    this.router = $state.raw(router);
    this.details = $state.raw(
      resource(
        () => {
          const slug = this.router.match('/products/');
          return slug === undefined ? undefined : { slug };
        },
        async (variables, { signal }) => {
          const answer = await gql.send(ProductDetails, variables, { signal });
          session.seen(signal, answer.viewer);
          return answer;
        },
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
        { staleTime: 30_000, name: 'reviews', groups: [products] },
      ),
    );
  }

  /** What the address says of the reviews: `?stars=4&after=...`. */
  chosenReviews() {
    const params = this.router.url.searchParams;
    return { after: params.get('after') ?? undefined, stars: STARS.find((n) => String(n) === params.get('stars')) };
  }

  /**
   * Writes the newest stock into the product. For an effect, which runs again when a request ends: its answer may have
   * been read before the event. `update()` lets a request that is running finish, and does not count the rest of the
   * product as fresh.
   */
  applyStock() {
    const { details } = this;
    const stock = this.stock.newest;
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
